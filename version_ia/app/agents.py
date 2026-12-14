"""Los tres agentes del Taller de Prótesis, sobre la API de Google Gemini (nivel gratuito).

1. Entrevistador clínico: recoge, conversando, dónde y para qué se quiere la prótesis.
2. Ingeniero biomédico de viabilidad: evalúa la viabilidad y produce una especificación técnica.
3. Modelador 3D: convierte la especificación en piezas paramétricas para Blender.

Clave: variable GEMINI_API_KEY (o GOOGLE_API_KEY), o un archivo `clave_gemini.txt`
en la carpeta version_ia con la clave en una sola línea.
Modelos: variable GEMINI_MODEL, una lista separada por comas, de mejor a peor. Si un
modelo está saturado (503), sin cupo gratuito (429) o no existe (404), se pasa al siguiente.
"""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

def _lista(variable: str, defecto: str) -> list[str]:
    return [m.strip() for m in os.environ.get(variable, defecto).split(",") if m.strip()]


# Agentes 2 y 3: calidad primero; si un modelo está saturado, se baja al siguiente.
MODELOS = _lista(
    "GEMINI_MODEL",
    "gemini-3.8-flash,gemini-4-hydrogen,gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite",
)
# Agente 1 (la conversación): rapidez primero.
MODELOS_RAPIDOS = _lista(
    "GEMINI_MODEL_RAPIDO", "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash"
)
PAUSA_MODELO_S = 300  # tiempo que se salta un modelo saturado o sin cupo
_pausados: dict[str, float] = {}
ARCHIVO_CLAVE = Path(__file__).resolve().parent.parent / "clave_gemini.txt"

_client = None


class AgentError(RuntimeError):
    """Error que la web muestra a la persona, con el código HTTP que corresponde."""

    def __init__(self, mensaje: str, status: int = 502):
        super().__init__(mensaje)
        self.status = status


def _clave() -> str:
    clave = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if not clave and ARCHIVO_CLAVE.exists():
        clave = ARCHIVO_CLAVE.read_text(encoding="utf-8").strip()
    if not clave:
        raise AgentError(
            "No hay clave de Gemini. Créala gratis en https://aistudio.google.com/apikey y "
            "guárdala en version_ia/clave_gemini.txt o en la variable GEMINI_API_KEY.",
            401,
        )
    return clave


def client():
    global _client
    if _client is None:
        from google import genai

        from google.genai import types

        _client = genai.Client(
            api_key=_clave(),
            # Sin reintentos internos: si un modelo falla, pasamos rápido al siguiente.
            http_options=types.HttpOptions(timeout=180_000, retry_options=types.HttpRetryOptions(attempts=1)),
        )
    return _client


def _contenido(messages: list[dict]) -> list[dict]:
    """Convierte el historial al formato de Gemini (el asistente se llama 'model')."""
    return [
        {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
        for m in messages
    ]


def _llamar(modelo: str, contents: list[dict], config):
    """Una llamada a un modelo. Devuelve la respuesta o lanza AgentError."""
    from google.genai import errors

    try:
        return client().models.generate_content(model=modelo, contents=contents, config=config)
    except errors.ClientError as e:
        if e.code == 429:
            raise AgentError(
                "Se ha alcanzado el límite gratuito de Gemini. Espera un minuto (o hasta mañana "
                "si es el límite diario) y vuelve a intentarlo.",
                429,
            )
        if e.code in (400, 401, 403) and "key" in str(e).lower():
            raise AgentError("La clave de Gemini no es válida. Revisa clave_gemini.txt o GEMINI_API_KEY.", 401)
        if e.code == 404:
            raise AgentError(f"El modelo '{modelo}' no existe o no está disponible.", 404)
        raise AgentError(f"Error de la API de Gemini ({e.code}): {e.message}", 502)
    except errors.ServerError as e:
        raise AgentError(f"Gemini está saturado ahora mismo ({e.code}). Inténtalo en un momento.", 503)
    except errors.APIError as e:
        raise AgentError(f"Error de la API de Gemini: {e}", 502)
    except OSError as e:  # sin conexión, DNS
        raise AgentError(f"No se pudo conectar con Gemini. Revisa la conexión a internet. ({e})", 503)
    except Exception as e:
        if type(e).__module__.startswith("httpx"):  # timeouts y errores de red
            raise AgentError(f"No se pudo conectar con Gemini. Revisa la conexión a internet. ({e})", 503)
        raise


def _parse(*, system: str, messages: list[dict], schema: type[BaseModel], effort: str, rapido: bool = False) -> BaseModel:
    """Llamada con salida JSON estructurada, validada después con Pydantic.

    Prueba los modelos de MODELOS en orden y salta al siguiente si uno está saturado,
    sin cupo o no existe. `effort` se conserva por compatibilidad con la versión de Claude.
    """
    from google.genai import types

    config = types.GenerateContentConfig(
        system_instruction=system,
        response_mime_type="application/json",
        response_json_schema=schema.model_json_schema(),
        max_output_tokens=32000,
        temperature=0.4,
        # La entrevista es una conversación: si un modelo tarda más de 40 s, se prueba otro.
        http_options=types.HttpOptions(timeout=40_000, retry_options=types.HttpRetryOptions(attempts=1)) if rapido else None,
    )
    contents = _contenido(messages)
    lista = MODELOS_RAPIDOS if rapido else MODELOS
    ahora = time.time()
    # Primero los modelos que no han fallado hace poco; los pausados quedan como último recurso.
    candidatos = [m for m in lista if _pausados.get(m, 0) <= ahora] + [m for m in lista if _pausados.get(m, 0) > ahora]
    candidatos += [None] + candidatos  # None = pausa breve y una segunda ronda si todo estaba saturado
    error: AgentError | None = None
    for modelo in candidatos:
        if modelo is None:
            if error is None or error.status not in (429, 503):
                break
            time.sleep(8)
            continue
        for _ in range(2):  # un reintento si el JSON llega incompleto o no cuadra con el esquema
            try:
                response = _llamar(modelo, contents, config)
            except AgentError as e:
                if e.status in (404, 429, 503):
                    _pausados[modelo] = time.time() + PAUSA_MODELO_S
                    print(f"[agentes] {modelo}: {e} -> pruebo el siguiente modelo", flush=True)
                    error = e
                    break
                raise
            candidato = response.candidates[0] if response.candidates else None
            motivo = str(getattr(candidato, "finish_reason", "") or "")
            if not candidato or any(k in motivo for k in ("SAFETY", "PROHIBITED", "BLOCKLIST", "RECITATION")):
                raise AgentError("El modelo rechazó la petición. Reformula la información e inténtalo de nuevo.")
            try:
                resultado = schema.model_validate_json(response.text or "")
                print(f"[agentes] {schema.__name__} respondido por {modelo}", flush=True)
                return resultado
            except ValidationError as e:
                detalle = "MAX_TOKENS" if "MAX_TOKENS" in motivo else str(e)[:300]
                error = AgentError(f"La respuesta del agente quedó incompleta o mal formada. Inténtalo de nuevo. ({detalle})")
    if error and error.status == 404:
        error = AgentError("Ninguno de los modelos de GEMINI_MODEL está disponible con tu clave.", 502)
    raise error or AgentError("No se pudo obtener respuesta de Gemini.")


# ---------------------------------------------------------------------------
# Agente 1: Entrevistador clínico
# ---------------------------------------------------------------------------

class DatosPaciente(BaseModel):
    zona_corporal: str = Field(description="Parte del cuerpo: p. ej. 'mano', 'antebrazo', 'pierna bajo rodilla'")
    lado: str = Field(description="izquierdo / derecho / bilateral / no aplica")
    nivel_amputacion: str = Field(description="p. ej. transradial, transtibial, transfemoral, parcial de mano, dedos")
    causa: str
    tiempo_desde_amputacion: str
    edad: str
    peso_kg: str
    altura_cm: str
    estado_munon: str = Field(description="Cicatrización, sensibilidad, volumen, dolor")
    nivel_actividad: str = Field(description="Sedentario, moderado, activo, deportista")
    objetivos: str = Field(description="Para qué quiere usar la prótesis")
    preferencias_esteticas: str
    condiciones_medicas: str = Field(description="Diabetes, problemas vasculares, alergias, etc.")


class RespuestaEntrevista(BaseModel):
    respuesta: str = Field(description="Mensaje para la persona, en español")
    datos: DatosPaciente
    campos_pendientes: list[str]
    completo: bool


SYSTEM_ENTREVISTA = """Eres Lucía, la entrevistadora clínica de un taller de diseño de prótesis: cálida y clara.
Tu objetivo es averiguar, conversando en español, en qué parte del cuerpo quiere la persona la prótesis y el contexto necesario para evaluarla.

Datos a reunir (campos de `datos`):
- zona_corporal, lado, nivel_amputacion (imprescindibles)
- objetivos y nivel_actividad (imprescindibles)
- causa, tiempo_desde_amputacion, edad, peso_kg, altura_cm, estado_munon, condiciones_medicas, preferencias_esteticas (importantes; si la persona no lo sabe o no quiere decirlo, anota "no indicado" y sigue)

Cómo conversar:
- Haz como máximo dos preguntas por turno, empezando por la zona del cuerpo.
- Si la persona usa términos coloquiales ("me falta la mano desde la muñeca"), tradúcelos al nivel clínico (desarticulación de muñeca) y confírmalo con ella.
- Sé respetuoso: puede tratarse de una pérdida reciente. No des diagnósticos médicos.
- En `datos` devuelve SIEMPRE todo lo que sabes hasta ahora (cadena vacía si aún no lo sabes).
- `campos_pendientes`: nombres de los campos que siguen vacíos.
- Si el último mensaje trae una nota del sistema con datos corregidos a mano en la ficha, esos datos son definitivos: cópialos tal cual en `datos`, no vuelvas a preguntarlos y tenlos en cuenta en la conversación (si cambian algo que ya habíais hablado, menciónalo con naturalidad).
- Marca `completo: true` solo cuando tengas los imprescindibles y hayas preguntado al menos una vez por los importantes. En ese turno, resume los datos en `respuesta` y di que Darío, el ingeniero biomédico del taller, evaluará la viabilidad."""


def entrevistar(historial: list[dict], fijados: dict | None = None) -> RespuestaEntrevista:
    """`fijados`: campos que la persona corrigió a mano en la ficha; Lucía no puede cambiarlos."""
    messages = [
        {"role": m["role"], "content": m["content"]}
        for m in historial
        if m.get("role") in ("user", "assistant") and m.get("content")
    ]
    if not messages or messages[0]["role"] != "user":
        raise AgentError("La conversación debe empezar con un mensaje de la persona.")

    fijados = {
        k: str(v).strip() for k, v in (fijados or {}).items()
        if k in DatosPaciente.model_fields and str(v).strip()
    }
    if fijados and messages[-1]["role"] == "user":
        nota = ("\n\n[Nota del sistema: la persona ha corregido a mano estos datos en la ficha. "
                "Son definitivos: " + json.dumps(fijados, ensure_ascii=False) + "]")
        messages[-1] = {**messages[-1], "content": messages[-1]["content"] + nota}

    resp = _parse(system=SYSTEM_ENTREVISTA, messages=messages, schema=RespuestaEntrevista, effort="low", rapido=True)
    if fijados:
        # Garantía: aunque el modelo se equivoque, las correcciones de la persona mandan.
        resp.datos = resp.datos.model_copy(update=fijados)
        resp.campos_pendientes = [c for c in resp.campos_pendientes if c not in fijados]
    return resp


# ---------------------------------------------------------------------------
# Agente 2: Ingeniero biomédico de viabilidad (versión mejorada)
# ---------------------------------------------------------------------------

class Factor(BaseModel):
    area: Literal["clinico", "biomecanico", "funcional", "economico", "psicosocial"]
    nombre: str
    valoracion: Literal["favorable", "atencion", "desfavorable"]
    detalle: str


class OpcionProtesis(BaseModel):
    tipo: str = Field(description="p. ej. 'mioeléctrica', 'accionada por cuerpo', 'pasiva estética', 'pie de carbono de respuesta dinámica'")
    descripcion: str
    adecuacion: int = Field(description="0-100, adecuación para esta persona")
    pros: list[str]
    contras: list[str]
    coste_min_eur: int
    coste_max_eur: int


class Componente(BaseModel):
    nombre: str = Field(description="Encaje, liner, suspensión, articulación, dispositivo terminal, pie, pilón...")
    funcion: str
    material: str


class Medida(BaseModel):
    nombre: str = Field(description="p. ej. 'longitud del encaje', 'diámetro proximal', 'longitud total'")
    valor_mm: float
    justificacion: str


class EvaluacionViabilidad(BaseModel):
    veredicto: Literal["viable", "viable_con_condiciones", "no_viable_por_ahora"]
    puntuacion: int = Field(description="0-100")
    resumen: str
    factores: list[Factor]
    opcion_recomendada: OpcionProtesis
    alternativas: list[OpcionProtesis]
    componentes: list[Componente]
    medidas_diseno: list[Medida]
    peso_estimado_g: int
    requisitos_previos: list[str] = Field(description="Lo que debe cumplirse antes de fabricar")
    riesgos: list[str]
    equipo_profesional: list[str] = Field(description="Profesionales que deben intervenir")
    siguientes_pasos: list[str]
    supuestos: list[str] = Field(description="Datos que faltaban y que has supuesto")


SYSTEM_VIABILIDAD = """Eres Darío, el ingeniero biomédico de un taller de diseño de prótesis: ingeniero biomédico y técnico ortoprotésico sénior.
No te limitas a decir si la prótesis es viable: produces una evaluación técnica y una especificación de diseño que Vera, la modeladora 3D del taller, usará para modelarla en 3D.

Evalúa:
1. Factores clínicos (estado y madurez del muñón, tiempo desde la amputación, condiciones médicas, piel, dolor). Un muñón inmaduro o sin cicatrizar suele significar "viable_con_condiciones" o "no_viable_por_ahora" para la definitiva, aunque se pueda plantear una provisional.
2. Factores biomecánicos (longitud del muñón, palanca, cargas según peso y actividad; para miembro inferior, el nivel funcional tipo K0-K4).
3. Factores funcionales (si la opción cumple los objetivos que expresó la persona).
4. Factores económicos y psicosociales (rangos de coste orientativos en euros en España, mantenimiento, curva de aprendizaje).

Después:
- Compara opciones reales de prótesis (recomendada + 1 a 3 alternativas) con adecuación 0-100.
- Lista los componentes de la recomendada con material.
- Da `medidas_diseno` en milímetros, estimadas de forma antropométrica a partir de altura, peso, sexo/edad si se conocen y nivel de amputación (longitud del encaje, diámetros proximal y distal, longitud total del segmento a reponer, tamaño de mano o pie...). Incluye al menos 5 medidas.
- Deja claro en `supuestos` lo que has estimado por falta de datos.
- `equipo_profesional` y `requisitos_previos` deben recordar que la prescripción final corresponde a un médico rehabilitador y la fabricación a un técnico ortoprotésico.

Responde en español, con rigor y sin inventar certezas: esto es una evaluación orientativa, no una prescripción médica."""


def evaluar_viabilidad(datos: dict) -> EvaluacionViabilidad:
    contenido = "Datos recogidos por Lucía (entrevistadora):\n" + json.dumps(datos, ensure_ascii=False, indent=2)
    return _parse(
        system=SYSTEM_VIABILIDAD,
        messages=[{"role": "user", "content": contenido}],
        schema=EvaluacionViabilidad,
        effort="high",
    )


# ---------------------------------------------------------------------------
# Agente 3: Modelador 3D para Blender
# ---------------------------------------------------------------------------

MATERIALES = {
    # nombre: (color base RGB lineal, metálico, rugosidad)
    "fibra_carbono": ((0.03, 0.03, 0.035), 0.1, 0.35),
    "titanio": ((0.55, 0.55, 0.58), 1.0, 0.3),
    "aluminio": ((0.78, 0.79, 0.81), 1.0, 0.22),
    "silicona_piel": ((0.80, 0.55, 0.42), 0.0, 0.55),
    "polimero_blanco": ((0.85, 0.85, 0.83), 0.0, 0.4),
    "goma_negra": ((0.02, 0.02, 0.02), 0.0, 0.85),
    "gel_liner": ((0.35, 0.6, 0.75), 0.0, 0.3),
    "acento_naranja": ((0.9, 0.32, 0.05), 0.0, 0.35),
}

MaterialNombre = Literal[
    "fibra_carbono", "titanio", "aluminio", "silicona_piel",
    "polimero_blanco", "goma_negra", "gel_liner", "acento_naranja",
]


class Vec3(BaseModel):
    x: float
    y: float
    z: float


class Pieza(BaseModel):
    nombre: str
    forma: Literal["cilindro", "cono", "esfera", "caja", "toroide"]
    material: MaterialNombre
    posicion: Vec3 = Field(description="Centro de la pieza, en metros")
    rotacion_grados: Vec3 = Field(description="Euler XYZ en grados")
    radio: float = Field(description="m. cilindro, cono (base inferior), esfera, toroide (radio mayor)")
    radio2: float = Field(description="m. cono (radio superior) o toroide (radio del tubo); 0 si no aplica")
    longitud: float = Field(description="m. altura de cilindro y cono; 0 si no aplica")
    tamano: Vec3 = Field(description="m. dimensiones completas de la caja; 0,0,0 si no aplica")


class ModeloProtesis(BaseModel):
    titulo: str
    descripcion: str
    piezas: list[Pieza]
    notas_modelado: list[str]


SYSTEM_MODELADO = """Eres Vera, la modeladora 3D de un taller de diseño de prótesis que prepara una previsualización en Blender.
Recibes la especificación de Darío (ingeniero biomédico) y la conviertes en un modelo de piezas primitivas que un script de Blender construirá.

Sistema de coordenadas (el de Blender): metros, Z hacia arriba, el modelo centrado en x=0, y=0, y apoyado en z=0 (lo más bajo de la prótesis toca z=0).
Primitivas (todas centradas en `posicion`, y luego giradas con `rotacion_grados`, Euler XYZ):
- cilindro: eje a lo largo del Z local; usa `radio` y `longitud`.
- cono: eje Z local; `radio` es la base inferior (-Z), `radio2` la superior (+Z); `longitud` la altura. Sirve para encajes troncocónicos y transiciones.
- esfera: `radio`. Escálala con varias esferas para articulaciones y dedos redondeados.
- caja: `tamano` son las dimensiones completas en x, y, z. Para palmas, quillas del pie, carcasas de batería.
- toroide: en el plano XY local; `radio` es el radio mayor y `radio2` el del tubo. Para anillos de bloqueo, bordes del encaje y abrazaderas.
Rellena con 0 los campos que una forma no usa.

Materiales disponibles: fibra_carbono, titanio, aluminio, silicona_piel, polimero_blanco, goma_negra, gel_liner, acento_naranja.

Reglas:
- Respeta las medidas en mm de Darío (conviértelas a metros) y los componentes y materiales de la opción recomendada.
- Construye una prótesis reconocible y anatómicamente proporcionada: encaje y liner arriba, sistema de suspensión, estructura (pilón, articulaciones) y dispositivo terminal (mano con dedos, gancho, pie con quilla...).
- Las piezas deben tocarse o solaparse ligeramente: nada flotando.
- Usa entre 12 y 45 piezas. Los dedos de una mano: falanges de cilindro con articulaciones de esfera, algo flexionados.
- Un miembro superior se modela vertical, con el encaje arriba y la mano abajo, apoyada en z=0.
- `notas_modelado`: qué representa cada grupo de piezas y qué simplificaciones hiciste."""


def modelar(datos: dict, evaluacion: dict) -> ModeloProtesis:
    contenido = (
        "Datos de la persona:\n" + json.dumps(datos, ensure_ascii=False, indent=2)
        + "\n\nEvaluación y especificación de Darío:\n" + json.dumps(evaluacion, ensure_ascii=False, indent=2)
    )
    return _parse(
        system=SYSTEM_MODELADO,
        messages=[{"role": "user", "content": contenido}],
        schema=ModeloProtesis,
        effort="medium",
    )
