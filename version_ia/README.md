# Taller de Prótesis

Web de diseño asistido de prótesis con tres agentes de IA sobre **Google Gemini** (nivel gratuito):

| Paso | Agente | Qué hace |
|---|---|---|
| 01 | **Entrevistador clínico** | Conversa con la persona y rellena la ficha del caso: zona del cuerpo, lado, nivel de amputación, objetivos, actividad, estado del muñón… |
| 02 | **Ingeniero biomédico de viabilidad** | Puntúa la viabilidad (0-100) y da un veredicto. Evalúa factores clínicos, biomecánicos, funcionales, económicos y psicosociales. Compara opciones de prótesis con su coste, lista componentes y materiales y calcula las **medidas de diseño en mm** que usa el Agente 3. |
| 03 | **Modelador 3D** | Convierte la especificación en piezas paramétricas, genera un script `bpy` y ejecuta Blender sin interfaz para exportar `.glb`, `.blend` y un render `.png`. La web lo muestra en un visor 3D. |

> Cambio sobre el Agente 2: en lugar de responder solo "viable / no viable", ahora entrega una especificación técnica completa. Así el Agente 3 modela a partir de medidas y componentes ya validados, no solo de lo que contó la persona.

## Requisitos

- Python 3.10+
- Blender 4.x o 5.x (se detecta en `C:\Program Files\Blender Foundation`; si está en otro sitio, define `BLENDER_PATH`)
- Una clave gratuita de Gemini: https://aistudio.google.com/apikey

## Arranque

Doble clic en `iniciar.bat`. La primera vez instala las dependencias y te pide la clave de Gemini, que guarda en `clave_gemini.txt` (no compartas ese archivo). También puedes usar la variable `GEMINI_API_KEY`.

Abre http://localhost:8000.

Si el visor 3D no carga, comprueba que hay conexión a internet: three.js se descarga de unpkg.com.

## Configuración

| Variable | Por defecto | Uso |
|---|---|---|
| `GEMINI_MODEL` | `gemini-3.8-flash,gemini-4-hydrogen,gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite` | Modelos de los Agentes 2 y 3, de mejor a peor. Si uno está saturado (503), sin cupo (429) o no existe (404), se usa el siguiente y se salta durante 5 minutos. |
| `GEMINI_MODEL_RAPIDO` | `gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash` | Modelos de la entrevista (Agente 1), elegidos por rapidez. |
| `BLENDER_PATH` | autodetección | Ruta a `blender.exe` |
| `BLENDER_ENGINE` | `CYCLES` | Motor de render. `BLENDER_EEVEE` es más rápido, pero necesita una GPU compatible con Vulkan (en este equipo, con la AMD R5, Blender se cierra). |

Con Cycles en CPU el render tarda entre 1 y 2 minutos. Mientras tanto, la web muestra una previsualización hecha con las mismas piezas.

## Estructura

```
app/agents.py          Los tres agentes (salidas estructuradas con Pydantic)
app/blender_builder.py Plantilla del script de Blender y su ejecución
app/server.py          API FastAPI y trabajos de Blender en segundo plano
static/                Interfaz (HTML, CSS y visor three.js)
outputs/<id>/          Script .py, modelo.json, .glb, .blend y render.png de cada modelo
```

## Límites y privacidad del nivel gratuito

- Cada caso completo hace al menos 3 peticiones, más una por cada turno de la entrevista. Si Gemini responde que se ha alcanzado el límite, espera un minuto, o hasta el día siguiente si se ha agotado el cupo diario.
- **En el nivel gratuito, Google puede usar lo que se envía para mejorar sus productos.** No escribas nombres, DNI ni otros datos que identifiquen a una persona real. Para usarla con pacientes reales, activa la facturación en el proyecto de Google (el nivel de pago no usa los datos para entrenar) o vuelve a la versión con la API de Claude.

Esta herramienta es orientativa. La prescripción la hace un médico rehabilitador y la fabricación, un técnico ortoprotésico.
