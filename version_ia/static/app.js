import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const estado = {
  historial: [],
  datos: null,
  completo: false,
  evaluacion: null,
  modelo: null,
  paso: 1,
  editados: {},          // campos corregidos a mano en la ficha (Lucía no los cambia)
  datosEvaluados: null,  // datos con los que Darío hizo el informe actual
  informeViejo: false,   // se cambiaron datos después del informe
  modeloViejo: false,    // el modelo se hizo con datos o un informe anteriores
};
const CLAVE_CASO = "taller-protesis:caso:v1";

const $ = (sel) => document.querySelector(sel);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(ruta, cuerpo) {
  const r = await fetch(ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.detail || `Error ${r.status}`);
  return json;
}

/* ---------- Navegación ---------- */
function irA(n) {
  estado.paso = n;
  guardar();
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("activo", p.id === `panel-${n}`));
  document.querySelectorAll(".paso").forEach((b) => {
    const k = Number(b.dataset.paso);
    b.classList.toggle("activo", k === n);
    if (k < n) b.classList.add("hecho");
  });
  if (n === 3) visor.redimensionar();
}
function habilitar(n) { $(`.paso[data-paso="${n}"]`).disabled = false; }
document.querySelectorAll(".paso").forEach((b) => b.addEventListener("click", () => irA(Number(b.dataset.paso))));

/* ---------- Paso 1: entrevista ---------- */
const ETIQUETAS = {
  zona_corporal: "Zona", lado: "Lado", nivel_amputacion: "Nivel", causa: "Causa",
  tiempo_desde_amputacion: "Tiempo", edad: "Edad", peso_kg: "Peso (kg)", altura_cm: "Altura (cm)",
  estado_munon: "Muñón", nivel_actividad: "Actividad", objetivos: "Objetivos",
  preferencias_esteticas: "Estética", condiciones_medicas: "Cond. médicas",
};

function pintarFicha() {
  $("#ficha").innerHTML = Object.entries(ETIQUETAS)
    .map(([k, et]) => `<dt>${et}</dt><dd class="${claseDato(k)}">${htmlDato(k)}</dd>`).join("");
}

const claseDato = (k) => `${estado.datos?.[k] ? "" : "vacio"} ${k in estado.editados ? "editado" : ""}`;

function htmlDato(k) {
  const et = ETIQUETAS[k], valor = estado.datos?.[k], editado = k in estado.editados;
  const ayuda = editado ? "Corregido a mano: Lucía no lo cambiará. Pulsa para editarlo." : `Pulsa para corregir: ${et}`;
  return `<button type="button" class="dato" data-campo="${k}" title="${esc(ayuda)}" aria-label="${esc(et)}: ${esc(valor || "sin dato")}. ${esc(ayuda)}">
      <span class="dato-valor">${esc(valor || "—")}</span>${editado ? `<span class="marca-editado mono">✎ editado</span>` : ""}
    </button>`;
}

function repintarDato(k, dd) {
  dd.className = claseDato(k);
  dd.innerHTML = htmlDato(k);
}

/* Edición a mano de la ficha */
const NUMERICOS = { edad: [0, 120, "años"], peso_kg: [2, 300, "kg"], altura_cm: [30, 250, "cm"] };

function validarDato(campo, valor) {
  const rango = NUMERICOS[campo];
  if (!valor || !rango || /^no indicado$/i.test(valor)) return null;
  const n = Number(valor.replace(",", "."));
  if (!Number.isFinite(n)) return "Escribe solo un número (o déjalo vacío).";
  if (n < rango[0] || n > rango[1]) return `Debe estar entre ${rango[0]} y ${rango[1]} ${rango[2]}.`;
  return null;
}

function editarCampo(campo, dd) {
  const anterior = estado.datos?.[campo] || "";
  const input = document.createElement("input");
  input.className = "dato-input";
  input.value = anterior;
  input.id = `editar-${campo}`;
  input.setAttribute("aria-label", `Corregir ${ETIQUETAS[campo]} (Enter guarda, Escape cancela)`);
  if (NUMERICOS[campo]) input.inputMode = "decimal";
  const error = document.createElement("small");
  error.className = "dato-error";
  error.id = `error-${campo}`;
  input.setAttribute("aria-describedby", error.id);
  dd.replaceChildren(input, error);
  input.focus();
  input.select();

  let terminado = false;
  const acabar = (guardarCambio, devolverFoco) => {
    if (terminado) return;
    const valor = input.value.trim();
    if (guardarCambio) {
      const fallo = validarDato(campo, valor);
      if (fallo) {
        error.textContent = fallo;
        input.setAttribute("aria-invalid", "true");
        return; // se queda abierto hasta que lo corrija o pulse Escape
      }
    }
    terminado = true;
    if (guardarCambio && valor !== anterior) aplicarCorreccion(campo, valor);
    repintarDato(campo, dd);
    if (devolverFoco) dd.querySelector(".dato").focus();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); acabar(true, true); }
    else if (e.key === "Escape") { e.preventDefault(); acabar(false, true); }
  });
  input.addEventListener("input", () => { error.textContent = ""; input.removeAttribute("aria-invalid"); });
  input.addEventListener("blur", () => acabar(true, false));
}

function aplicarCorreccion(campo, valor) {
  estado.datos = { ...(estado.datos || {}), [campo]: valor };
  if (valor) estado.editados[campo] = valor;
  else delete estado.editados[campo]; // vaciarlo devuelve el campo a Lucía
  if (estado.evaluacion) estado.informeViejo = true;
  if (estado.modelo) estado.modeloViejo = true;
  pintarAvisos();
  guardar();
}

$("#ficha").addEventListener("click", (e) => {
  const boton = e.target.closest(".dato");
  if (boton) editarCampo(boton.dataset.campo, boton.closest("dd"));
});

/* Avisos de informe o modelo desactualizados */
function pintarAvisos() {
  const aviso = (texto, accion, etiqueta) => `<div class="aviso-viejo" role="status">
    <span>${texto}</span><button class="btn btn-acento" data-accion="${accion}">${etiqueta}</button></div>`;
  $("#aviso-viejo-2").innerHTML = estado.informeViejo
    ? aviso("Has cambiado datos del caso después de este informe: puede no estar actualizado.", "evaluar", "Volver a evaluar")
    : "";
  $("#aviso-viejo-3").innerHTML = estado.informeViejo
    ? aviso("Has cambiado datos del caso: primero conviene que Darío vuelva a evaluar, y después regenerar el modelo.", "ir-2", "Ir al informe")
    : estado.modeloViejo
      ? aviso("Este modelo se creó con datos o un informe anteriores: puede no estar actualizado.", "modelar", "Regenerar el modelo")
      : "";
}

document.addEventListener("click", (e) => {
  const accion = e.target.closest(".aviso-viejo [data-accion]")?.dataset.accion;
  if (accion === "evaluar") evaluar();
  else if (accion === "ir-2") irA(2);
  else if (accion === "modelar") modelar();
});

function burbuja(rol, texto) {
  const div = document.createElement("div");
  div.className = `msg ${rol}`;
  if (rol.startsWith("assistant")) {
    const autor = document.createElement("div");
    autor.className = "msg-autor";
    autor.innerHTML = `<span class="avatar mini" aria-hidden="true">L</span> Lucía`;
    const cuerpo = document.createElement("div");
    if (rol.includes("escribiendo")) {
      cuerpo.className = "puntos";
      cuerpo.setAttribute("role", "status");
      cuerpo.innerHTML = `<i></i><i></i><i></i><span class="solo-lector">${esc(texto)}</span>`;
    } else {
      cuerpo.textContent = texto;
    }
    div.append(autor, cuerpo);
  } else {
    div.textContent = texto;
  }
  $("#chat").appendChild(div);
  $("#chat").scrollTop = $("#chat").scrollHeight;
  return div;
}

const SALUDO = "Hola, soy Lucía, la entrevistadora clínica del taller. Te haré unas preguntas para entender qué prótesis necesitas.\n\n¿En qué parte del cuerpo querrías la prótesis? Por ejemplo: mano, antebrazo, brazo, dedos, pie, pierna por debajo o por encima de la rodilla…";
burbuja("assistant", SALUDO);
pintarFicha();

$("#form-chat").addEventListener("submit", async (e) => {
  e.preventDefault();
  const texto = $("#texto").value.trim();
  if (!texto) return;
  $("#aviso-caso")?.remove(); // escribir sin elegir = empezar un caso nuevo
  $("#texto").value = "";
  burbuja("user", texto);
  estado.historial.push({ role: "user", content: texto });

  const boton = $("#form-chat button");
  boton.disabled = true;
  const pensando = burbuja("assistant escribiendo", "Lucía está escribiendo…");
  try {
    // El saludo inicial va como contexto en el primer mensaje de la persona.
    const historial = estado.historial.map((m, i) =>
      i === 0 ? { ...m, content: `(El asistente saludó: "${SALUDO}")\n\n${m.content}` } : m);
    const r = await api("/api/agente1", { historial, fijados: estado.editados });
    pensando.remove();
    burbuja("assistant", r.respuesta);
    estado.historial.push({ role: "assistant", content: r.respuesta });
    estado.datos = { ...r.datos, ...estado.editados }; // las correcciones a mano mandan
    estado.completo = r.completo;
    guardar();
    pintarFicha();
    $("#ir-2").disabled = !r.completo;
    if (r.completo) habilitar(2);
  } catch (err) {
    pensando.remove();
    estado.historial.pop();
    burbuja("error", `⚠ ${err.message}`);
    $("#texto").value = texto;
  } finally {
    boton.disabled = false;
    $("#texto").focus();
  }
});

$("#texto").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#form-chat").requestSubmit(); }
});

$("#ir-2").addEventListener("click", () => evaluar());
document.querySelector('.paso[data-paso="2"]').addEventListener("click", () => { if (!estado.evaluacion) evaluar(); });

/* ---------- Paso 2: viabilidad ---------- */
const VEREDICTOS = {
  viable: "Viable",
  viable_con_condiciones: "Viable con condiciones",
  no_viable_por_ahora: "No viable por ahora",
};

/* ---------- Pantallas de espera ---------- */
// La lista describe qué revisa el agente; avanza a un ritmo estimado porque Gemini no informa
// del progreso real. El último punto nunca se marca como hecho hasta que llega el resultado.
const MOVIMIENTO_REDUCIDO = matchMedia("(prefers-reduced-motion: reduce)");
const esperas = {};

function iniciarEspera(id, contenedor, { letra, color, titulo, nota, pasos, tiempos, extra = "" }) {
  esperas[id]?.parar();
  contenedor.innerHTML = `
    <div class="espera" role="status" aria-live="polite" style="--c:var(${color})">
      <div class="espera-cabecera">
        <div class="avatar grande latiendo" aria-hidden="true">${letra}</div>
        <div><strong>${titulo}</strong><span class="espera-tiempo mono">0:00 · ${nota}</span></div>
      </div>
      <ol class="espera-pasos">${pasos.map((p, i) => `<li class="${i === 0 ? "en-curso" : ""}">${p}</li>`).join("")}</ol>
    </div>${extra}`;
  const items = [...contenedor.querySelectorAll(".espera-pasos li")];
  const reloj = contenedor.querySelector(".espera-tiempo");
  const inicio = Date.now();
  const marcar = (hechos) => items.forEach((li, i) => {
    li.className = i < hechos ? "hecho" : i === hechos ? "en-curso" : "";
  });
  const intervalo = setInterval(() => {
    const seg = Math.floor((Date.now() - inicio) / 1000);
    reloj.textContent = `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")} · ${nota}`;
    marcar(Math.min(tiempos.filter((t) => seg >= t).length, items.length - 1));
  }, 1000);
  const espera = {
    parar() { clearInterval(intervalo); if (esperas[id] === espera) delete esperas[id]; },
    // Marca todo como hecho y deja verlo un instante antes de mostrar el resultado.
    async completar() {
      espera.parar();
      marcar(items.length);
      if (!MOVIMIENTO_REDUCIDO.matches) await new Promise((ok) => setTimeout(ok, 450));
    },
  };
  esperas[id] = espera;
  return espera;
}

const ESQUELETO_INFORME = `
  <div class="esqueleto" aria-hidden="true">
    <div class="esq-cabecera"><div class="esq esq-circulo"></div>
      <div class="esq-lineas"><div class="esq" style="width:22%"></div><div class="esq esq-titulo" style="width:55%"></div>
      <div class="esq" style="width:80%"></div><div class="esq" style="width:35%"></div></div></div>
    <div class="esq-rejilla">${'<div class="esq esq-tarjeta"></div>'.repeat(3)}</div>
    <div class="esq-rejilla">${'<div class="esq esq-tarjeta alta"></div>'.repeat(2)}</div>
  </div>`;

const SILUETA_PROTESIS = `
  <div class="silueta">
    <svg viewBox="0 0 120 220" aria-hidden="true">
      <path class="trazo" d="M38 12 H82 L74 78 Q60 88 46 78 Z" />
      <path class="trazo" d="M50 84 H70 V96 H50 Z" />
      <path class="trazo" d="M55 96 V170 M65 96 V170" />
      <path class="trazo" d="M50 170 H70 V182 H50 Z" />
      <path class="trazo" d="M44 182 Q40 200 50 204 H96 Q104 202 100 194 Q86 186 70 182 Z" />
    </svg>
    <p class="silueta-texto mono"></p>
  </div>`;

function textosRotando(elemento, textos, cadaMs = 3500) {
  let i = 0;
  elemento.textContent = textos[0];
  const t = setInterval(() => {
    if (!elemento.isConnected) return clearInterval(t);
    i = Math.min(i + 1, textos.length - 1);
    elemento.textContent = textos[i];
    if (i === textos.length - 1) clearInterval(t);
  }, cadaMs);
}

async function evaluar() {
  habilitar(2);
  irA(2);
  $("#aviso-viejo-2").innerHTML = "";
  const espera = iniciarEspera("dario", $("#informe"), {
    letra: "D", color: "--dario",
    titulo: "Darío está analizando tu caso",
    nota: "suele tardar alrededor de un minuto",
    pasos: ["Factores clínicos", "Biomecánica y cargas", "Objetivos funcionales", "Costes y aspectos psicosociales",
      "Comparación de opciones", "Componentes y medidas de diseño"],
    tiempos: [6, 14, 22, 31, 42],
    extra: ESQUELETO_INFORME,
  });
  try {
    const datosUsados = { ...(estado.datos || {}) };
    const evaluacion = await api("/api/agente2", { datos: datosUsados });
    await espera.completar();
    estado.evaluacion = evaluacion;
    estado.datosEvaluados = datosUsados;
    estado.informeViejo = false;
    if (estado.modelo) estado.modeloViejo = true; // el modelo se hizo con el informe anterior
    pintarAvisos();
    guardar();
    pintarInforme(estado.evaluacion);
  } catch (err) {
    espera.parar();
    estado.evaluacion = null;
    estado.informeViejo = false;
    pintarAvisos();
    $("#informe").innerHTML = `<div class="msg error">⚠ ${esc(err.message)}</div>
      <div class="acciones"><button class="btn" id="reintentar-2">Reintentar</button></div>`;
    $("#reintentar-2").onclick = evaluar;
  }
}

function medidor(valor, veredicto) {
  const color = { viable: "var(--ok)", viable_con_condiciones: "var(--aviso)", no_viable_por_ahora: "var(--mal)" }[veredicto];
  const c = 2 * Math.PI * 70;
  return `<div class="medidor">
    <svg width="160" height="160"><circle cx="80" cy="80" r="70" fill="none" stroke="var(--linea)" stroke-width="10"/>
    <circle class="medidor-arco" cx="80" cy="80" r="70" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"
      stroke-dasharray="${(c * valor) / 100} ${c}" style="--c:${c}"/></svg>
    <div class="medidor-valor"><div><strong data-valor="${valor}">${valor}</strong><span class="mono">/ 100 viabilidad</span></div></div>
  </div>`;
}

const lista = (items) => `<ul>${(items || []).map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
const euros = (n) => n.toLocaleString("es-ES") + " €";

function tarjetaOpcion(o, destacada) {
  return `<div class="tarjeta ${destacada ? "destacada" : ""}">
    ${destacada ? `<div class="chip" style="color:var(--acento)">Recomendada</div>` : ""}
    <h3>${esc(o.tipo)}</h3>
    <div class="barra"><i style="width:${o.adecuacion}%"></i></div>
    <div class="meta mono">Adecuación ${o.adecuacion}/100 · ${euros(o.coste_min_eur)} – ${euros(o.coste_max_eur)}</div>
    <p>${esc(o.descripcion)}</p>
    <div class="meta">A favor</div>${lista(o.pros)}
    <div class="meta">En contra</div>${lista(o.contras)}
  </div>`;
}

function pintarInforme(ev) {
  const puedeModelar = ev.veredicto !== "no_viable_por_ahora";
  $("#informe").innerHTML = `
    <div class="cabecera-informe">
      ${medidor(ev.puntuacion, ev.veredicto)}
      <div>
        <span class="veredicto v-${ev.veredicto}">${VEREDICTOS[ev.veredicto]}</span>
        <h2>${esc(ev.opcion_recomendada.tipo)}</h2>
        <p>${esc(ev.resumen)}</p>
        <div class="meta mono" style="color:var(--tenue)">Peso estimado: ${ev.peso_estimado_g} g</div>
      </div>
    </div>

    <div class="bloque"><h3>Factores evaluados</h3><div class="rejilla">
      ${ev.factores.map((f) => `<div class="tarjeta factor ${f.valoracion}">
        <div class="chip">${esc(f.area)} · ${esc(f.valoracion)}</div><h3>${esc(f.nombre)}</h3><p>${esc(f.detalle)}</p></div>`).join("")}
    </div></div>

    <div class="bloque"><h3>Opciones comparadas</h3><div class="rejilla">
      ${tarjetaOpcion(ev.opcion_recomendada, true)}${ev.alternativas.map((o) => tarjetaOpcion(o, false)).join("")}
    </div></div>

    <div class="bloque rejilla" style="grid-template-columns:repeat(auto-fit,minmax(380px,1fr))">
      <div><h3 class="mono" style="font-size:.75rem;color:var(--tenue);font-weight:500;letter-spacing:.12em">COMPONENTES</h3>
        <div class="tabla"><table><tr><th>Componente</th><th>Función</th><th>Material</th></tr>
        ${ev.componentes.map((c) => `<tr><td>${esc(c.nombre)}</td><td>${esc(c.funcion)}</td><td>${esc(c.material)}</td></tr>`).join("")}
        </table></div></div>
      <div><h3 class="mono" style="font-size:.75rem;color:var(--tenue);font-weight:500;letter-spacing:.12em">MEDIDAS DE DISEÑO</h3>
        <div class="tabla"><table><tr><th>Medida</th><th>mm</th><th>Justificación</th></tr>
        ${ev.medidas_diseno.map((m) => `<tr><td>${esc(m.nombre)}</td><td class="num">${m.valor_mm}</td><td>${esc(m.justificacion)}</td></tr>`).join("")}
        </table></div></div>
    </div>

    <div class="bloque"><div class="rejilla">
      <div class="tarjeta"><h3>Requisitos previos</h3>${lista(ev.requisitos_previos)}</div>
      <div class="tarjeta"><h3>Riesgos</h3>${lista(ev.riesgos)}</div>
      <div class="tarjeta"><h3>Equipo profesional</h3>${lista(ev.equipo_profesional)}</div>
      <div class="tarjeta"><h3>Siguientes pasos</h3>${lista(ev.siguientes_pasos)}</div>
      <div class="tarjeta"><h3>Supuestos del análisis</h3>${lista(ev.supuestos)}</div>
    </div></div>

    <div class="acciones">
      <button class="btn btn-acento" id="ir-3" ${puedeModelar ? "" : "disabled"}>Crear previsualización en Blender →</button>
      <button class="btn" id="volver-1">Volver a la entrevista</button>
      ${puedeModelar ? "" : `<span class="nota">El caso no es viable por ahora: revisa los requisitos previos o completa la entrevista.</span>`}
    </div>

    <div class="acciones descarga-informe">
      <button class="btn" id="descargar-informe">⬇ Descargar informe de viabilidad</button>
    </div>`;
  animarEntradaInforme();
  $("#volver-1").onclick = () => irA(1);
  $("#descargar-informe").onclick = () => descargarInforme(ev, estado.datosEvaluados || estado.datos);
  if (puedeModelar) $("#ir-3").onclick = modelar;
}

function animarEntradaInforme() {
  const informe = $("#informe");
  informe.classList.remove("entrando");
  void informe.offsetWidth; // reinicia las animaciones CSS
  informe.classList.add("entrando");
  informe.querySelectorAll(".rejilla").forEach((rej) =>
    [...rej.children].forEach((hijo, i) => hijo.style.setProperty("--i", i)));
  const numero = informe.querySelector(".medidor-valor strong");
  if (!numero || MOVIMIENTO_REDUCIDO.matches) return;
  const final = Number(numero.dataset.valor), inicio = performance.now(), dur = 1100;
  const paso = (t) => {
    const k = Math.min((t - inicio) / dur, 1);
    numero.textContent = Math.round(final * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

/* ---------- Descarga del informe de viabilidad ---------- */
function documentoInforme(ev, datos = {}) {
  const fecha = new Date().toLocaleString("es-ES", { dateStyle: "long", timeStyle: "short" });
  const ul = (items) => (items || []).length ? `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : "<p>—</p>";
  const opcion = (o, rec) => `<div class="op">
    <h3>${esc(o.tipo)}${rec ? ' <span class="rec">Recomendada</span>' : ""}</h3>
    <p class="meta">Adecuación ${o.adecuacion}/100 · ${euros(o.coste_min_eur)} – ${euros(o.coste_max_eur)}</p>
    <p>${esc(o.descripcion)}</p>
    <div class="dos"><div><strong>A favor</strong>${ul(o.pros)}</div><div><strong>En contra</strong>${ul(o.contras)}</div></div>
  </div>`;
  const ficha = Object.entries(ETIQUETAS)
    .map(([k, et]) => `<tr><th>${et}</th><td>${esc(datos?.[k] || "—")}</td></tr>`).join("");

  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<title>Informe de viabilidad · ${esc(ev.opcion_recomendada.tipo)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #1c1f24; max-width: 900px; margin: 2rem auto; padding: 0 1.5rem; line-height: 1.5; font-size: 14px; }
  h1 { margin: 0; font-size: 1.6rem; } h2 { border-bottom: 2px solid #e07a2f; padding-bottom: .3rem; margin-top: 2rem; font-size: 1.15rem; }
  h3 { margin: .2rem 0; font-size: 1rem; }
  .meta { color: #666; font-size: .85rem; margin: .2rem 0; }
  .veredicto { display: inline-block; padding: .25rem .7rem; border-radius: 999px; font-weight: bold; color: #fff; }
  .v-viable { background: #2e8b57; } .v-viable_con_condiciones { background: #d08a12; } .v-no_viable_por_ahora { background: #c0392b; }
  .puntuacion { font-size: 2rem; font-weight: bold; margin-left: .8rem; vertical-align: middle; }
  table { width: 100%; border-collapse: collapse; margin: .5rem 0; }
  th, td { text-align: left; padding: .4rem .6rem; border-bottom: 1px solid #ddd; vertical-align: top; }
  thead th { background: #f3f3f3; font-size: .8rem; text-transform: uppercase; }
  tbody th { width: 30%; color: #555; font-weight: normal; }
  .favorable { color: #2e8b57; } .atencion { color: #d08a12; } .desfavorable { color: #c0392b; }
  .op { border: 1px solid #ddd; border-radius: 8px; padding: .8rem 1rem; margin: .6rem 0; page-break-inside: avoid; }
  .rec { background: #e07a2f; color: #fff; font-size: .7rem; padding: .1rem .5rem; border-radius: 999px; vertical-align: middle; }
  .dos { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
  .aviso { margin-top: 2.5rem; padding: .8rem 1rem; background: #fff6ec; border-left: 4px solid #e07a2f; font-size: .85rem; }
  @media print { body { margin: 0; } h2 { page-break-after: avoid; } }
</style></head><body>
  <header>
    <p class="meta">Taller de Prótesis · Darío, ingeniero biomédico · Evaluación de viabilidad</p>
    <h1>Informe de viabilidad</h1>
    <p class="meta">Generado el ${esc(fecha)}</p>
  </header>

  <h2>Resultado</h2>
  <p><span class="veredicto v-${ev.veredicto}">${VEREDICTOS[ev.veredicto]}</span><span class="puntuacion">${ev.puntuacion}/100</span></p>
  <p><strong>Opción recomendada:</strong> ${esc(ev.opcion_recomendada.tipo)} · Peso estimado: ${ev.peso_estimado_g} g</p>
  <p>${esc(ev.resumen)}</p>

  <h2>Datos del caso</h2>
  <table><tbody>${ficha}</tbody></table>

  <h2>Factores evaluados</h2>
  <table><thead><tr><th>Área</th><th>Factor</th><th>Valoración</th><th>Detalle</th></tr></thead><tbody>
  ${ev.factores.map((f) => `<tr><td>${esc(f.area)}</td><td>${esc(f.nombre)}</td><td class="${f.valoracion}">${esc(f.valoracion)}</td><td>${esc(f.detalle)}</td></tr>`).join("")}
  </tbody></table>

  <h2>Opciones comparadas</h2>
  ${opcion(ev.opcion_recomendada, true)}${ev.alternativas.map((o) => opcion(o, false)).join("")}

  <h2>Componentes</h2>
  <table><thead><tr><th>Componente</th><th>Función</th><th>Material</th></tr></thead><tbody>
  ${ev.componentes.map((c) => `<tr><td>${esc(c.nombre)}</td><td>${esc(c.funcion)}</td><td>${esc(c.material)}</td></tr>`).join("")}
  </tbody></table>

  <h2>Medidas de diseño</h2>
  <table><thead><tr><th>Medida</th><th>mm</th><th>Justificación</th></tr></thead><tbody>
  ${ev.medidas_diseno.map((m) => `<tr><td>${esc(m.nombre)}</td><td>${m.valor_mm}</td><td>${esc(m.justificacion)}</td></tr>`).join("")}
  </tbody></table>

  <h2>Requisitos previos</h2>${ul(ev.requisitos_previos)}
  <h2>Riesgos</h2>${ul(ev.riesgos)}
  <h2>Equipo profesional</h2>${ul(ev.equipo_profesional)}
  <h2>Siguientes pasos</h2>${ul(ev.siguientes_pasos)}
  <h2>Supuestos del análisis</h2>${ul(ev.supuestos)}

  <p class="aviso">Herramienta orientativa: este informe no sustituye la valoración de un médico rehabilitador ni de un técnico ortoprotésico.</p>
</body></html>`;
}

function descargarInforme(ev, datos) {
  const blob = new Blob([documentoInforme(ev, datos)], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `informe_viabilidad_${new Date().toISOString().slice(0, 10)}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Paso 3: modelo 3D ---------- */
let sondeo = null;

async function modelar() {
  habilitar(3);
  irA(3);
  clearInterval(sondeo);
  $("#aviso-viejo-3").innerHTML = "";
  visor.esperando(SILUETA_PROTESIS);
  textosRotando($("#visor .silueta-texto"), [
    "Leyendo la especificación de Darío…", "Colocando el encaje…", "Añadiendo el pilón y las uniones…",
    "Dando forma a la mano o el pie…", "Asignando materiales…",
  ]);
  const espera = iniciarEspera("vera", $("#info-modelo"), {
    letra: "V", color: "--vera",
    titulo: "Vera está modelando",
    nota: "suele tardar menos de un minuto",
    pasos: ["Especificación de Darío", "Encaje", "Pilón y uniones", "Mano o pie", "Materiales y escena"],
    tiempos: [4, 9, 15, 22],
  });
  try {
    const r = await api("/api/agente3", { datos: estado.datos, evaluacion: estado.evaluacion });
    await espera.completar();
    estado.modelo = r;
    estado.modeloViejo = false;
    guardar();
    visor.desdePiezas(r.modelo.piezas, r.materiales);
    pintarInfoModelo(r);
    sondearBlender(r.trabajo);
  } catch (err) {
    espera.parar();
    visor.limpiar("No se pudo crear el modelo");
    $("#info-modelo").innerHTML = `<div class="msg error">⚠ ${esc(err.message)}</div>
      <div class="acciones"><button class="btn" id="reintentar-3">Reintentar</button></div>`;
    $("#reintentar-3").onclick = modelar;
    pintarAvisos();
  }
}

function pintarInfoModelo(r) {
  $("#info-modelo").innerHTML = `
    <div class="etiqueta mono">Modelo</div>
    <h3 style="font-size:1.2rem">${esc(r.modelo.titulo)}</h3>
    <p style="margin-top:0">${esc(r.modelo.descripcion)}</p>
    <div class="meta mono" style="color:var(--tenue);font-size:.78rem">${r.modelo.piezas.length} piezas</div>
    <div id="blender"><div class="estado-blender girando">Blender está construyendo y renderizando la escena…</div></div>
    <div class="descargas"><a class="btn" href="${r.script_url}" download>Descargar script de Blender (.py)</a></div>
    <details><summary>Notas de modelado</summary>${lista(r.modelo.notas_modelado)}</details>
    <div class="acciones"><button class="btn" id="regenerar">Generar otra variante</button></div>`;
  $("#regenerar").onclick = modelar;
}

function sondearBlender(id) {
  clearInterval(sondeo);
  sondeo = setInterval(async () => {
    const resp = await fetch(`/api/blender/${id}`).catch(() => null);
    if (!resp) return;
    // 404: el servidor se reinició y olvidó el trabajo; miramos si los archivos siguen en disco.
    const r = resp.status === 404 ? await recuperarBlender(id) : await resp.json().catch(() => null);
    if (!r || r.estado === "renderizando") return;
    clearInterval(sondeo);
    if (estado.modelo?.trabajo !== id) return;
    estado.modelo.blender = r;
    guardar();
    pintarBlender(r);
  }, 3000);
}

async function recuperarBlender(id) {
  const base = `/salidas/${id}`;
  const existe = (url) => fetch(url, { method: "HEAD" }).then((x) => x.ok).catch(() => false);
  if (!(await existe(`${base}/protesis.glb`))) {
    return { estado: "error", log: "El servidor se reinició antes de que Blender terminara. Pulsa «Generar otra variante» para crear el modelo de nuevo." };
  }
  return {
    estado: "listo",
    glb_url: `${base}/protesis.glb`,
    blend_url: `${base}/protesis.blend`,
    render_url: (await existe(`${base}/render.png`)) ? `${base}/render.png` : null,
  };
}

function pintarBlender(r) {
  const caja = $("#blender");
  if (r.estado === "listo") {
    caja.innerHTML = `
      <div class="estado-blender" style="color:var(--ok)">✓ Escena de Blender lista. El visor muestra el GLB exportado.</div>
      ${r.render_url ? `<img class="render" src="${r.render_url}?t=${Date.now()}" alt="Render de la prótesis generado con Blender">` : ""}
      <div class="descargas">
        <a class="btn" href="${r.blend_url}" download>Descargar escena (.blend)</a>
        <a class="btn" href="${r.glb_url}" download>Descargar modelo (.glb)</a>
        ${r.render_url ? `<a class="btn" href="${r.render_url}" download>Descargar render (.png)</a>` : ""}
      </div>`;
    visor.desdeGLB(r.glb_url);
  } else {
    caja.innerHTML = `<div class="estado-blender" style="color:var(--aviso)">Blender no pudo completar la escena. El visor muestra la previsualización web; puedes ejecutar el script .py en Blender.</div>
      <details><summary>Registro de Blender</summary><pre>${esc(r.log)}</pre></details>`;
  }
}

/* ---------- Visor three.js ---------- */
const visor = (() => {
  const cont = $("#visor");
  const aviso = $("#visor-estado");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  cont.appendChild(renderer.domElement);

  const escena = new THREE.Scene();
  escena.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const camara = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
  const controles = new OrbitControls(camara, renderer.domElement);
  controles.enableDamping = true;
  controles.autoRotate = true;
  controles.autoRotateSpeed = 1.2;
  renderer.domElement.addEventListener("pointerdown", () => { controles.autoRotate = false; });

  const luz = new THREE.DirectionalLight(0xffffff, 1.6);
  luz.position.set(2, 3, 2);
  escena.add(luz, new THREE.AmbientLight(0xffffff, 0.25));
  const rejilla = new THREE.GridHelper(2, 40, 0x3a3f47, 0x24282e);
  escena.add(rejilla);

  let actual = null;

  function redimensionar() {
    const { clientWidth: w, clientHeight: h } = cont;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camara.aspect = w / h;
    camara.updateProjectionMatrix();
  }
  new ResizeObserver(redimensionar).observe(cont);

  function poner(obj) {
    if (actual) escena.remove(actual);
    actual = obj;
    escena.add(obj);
    aviso.style.display = "none";
    const caja = new THREE.Box3().setFromObject(obj);
    const tam = caja.getSize(new THREE.Vector3());
    const centro = caja.getCenter(new THREE.Vector3());
    const d = Math.max(tam.x, tam.y, tam.z) || 0.3;
    rejilla.position.y = caja.min.y;
    rejilla.scale.setScalar(Math.max(d, 0.3));
    controles.target.copy(centro);
    camara.position.copy(centro).add(new THREE.Vector3(d * 1.2, d * 0.5, d * 1.6));
    controles.update();
  }

  function material(nombre, mats) {
    const m = mats[nombre] || { color: [0.7, 0.7, 0.7], metalico: 0, rugosidad: 0.5 };
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(...m.color, THREE.LinearSRGBColorSpace),
      metalness: m.metalico, roughness: m.rugosidad,
    });
  }

  // Misma convención que el script de Blender: Z arriba, Euler XYZ.
  function desdePiezas(piezas, mats) {
    const raiz = new THREE.Group();
    raiz.rotation.x = -Math.PI / 2; // Z-arriba (Blender) → Y-arriba (three.js)
    for (const p of piezas) {
      let g;
      const r = Math.max(p.radio, 0.0005);
      if (p.forma === "cilindro") { g = new THREE.CylinderGeometry(r, r, Math.max(p.longitud, 0.0005), 48); g.rotateX(Math.PI / 2); }
      else if (p.forma === "cono") { g = new THREE.CylinderGeometry(Math.max(p.radio2, 0), r, Math.max(p.longitud, 0.0005), 48); g.rotateX(Math.PI / 2); }
      else if (p.forma === "esfera") g = new THREE.SphereGeometry(r, 40, 20);
      else if (p.forma === "caja") g = new THREE.BoxGeometry(Math.max(p.tamano.x, 0.0005), Math.max(p.tamano.y, 0.0005), Math.max(p.tamano.z, 0.0005));
      else if (p.forma === "toroide") g = new THREE.TorusGeometry(r, Math.max(p.radio2, 0.0005), 24, 64);
      else continue;
      const malla = new THREE.Mesh(g, material(p.material, mats));
      malla.name = p.nombre;
      malla.position.set(p.posicion.x, p.posicion.y, p.posicion.z);
      const rad = THREE.MathUtils.degToRad;
      malla.rotation.set(rad(p.rotacion_grados.x), rad(p.rotacion_grados.y), rad(p.rotacion_grados.z), "ZYX");
      raiz.add(malla);
    }
    const envoltorio = new THREE.Group();
    envoltorio.add(raiz);
    poner(envoltorio);
    $("#visor-pie").textContent = "Previsualización web · Blender está generando la escena…";
  }

  function desdeGLB(url) {
    new GLTFLoader().load(url, (gltf) => {
      poner(gltf.scene);
      $("#visor-pie").textContent = "Modelo exportado desde Blender (.glb) · arrastra para girar · rueda para acercar";
    });
  }

  function limpiar(texto) {
    if (actual) escena.remove(actual);
    actual = null;
    aviso.textContent = texto;
    aviso.style.display = "grid";
  }

  function esperando(html) {
    limpiar("");
    aviso.innerHTML = html;
  }

  renderer.setAnimationLoop(() => { controles.update(); renderer.render(escena, camara); });
  return { desdePiezas, desdeGLB, limpiar, esperando, redimensionar };
})();

/* ---------- Guardado automático del caso ---------- */
// El caso se guarda solo en este navegador (localStorage); nunca sale del equipo.
function guardar() {
  if (!estado.historial.length) return;
  const caso = { ...estado, guardado: new Date().toISOString() };
  try { localStorage.setItem(CLAVE_CASO, JSON.stringify(caso)); } catch { /* almacenamiento lleno o bloqueado */ }
}

function leerCaso() {
  try {
    const caso = JSON.parse(localStorage.getItem(CLAVE_CASO));
    return caso?.historial?.length ? caso : null;
  } catch { return null; }
}

function borrarCaso() {
  try { localStorage.removeItem(CLAVE_CASO); } catch { /* nada que borrar */ }
}

function haceCuanto(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" });
  if (min < 60) return rtf.format(-min, "minute");
  if (min < 60 * 24) return rtf.format(-Math.round(min / 60), "hour");
  return rtf.format(-Math.round(min / 1440), "day");
}

function restaurar(caso) {
  Object.assign(estado, {
    historial: caso.historial, datos: caso.datos || null, completo: !!caso.completo,
    evaluacion: caso.evaluacion || null, modelo: caso.modelo || null,
    editados: caso.editados || {}, datosEvaluados: caso.datosEvaluados || null,
    informeViejo: !!caso.informeViejo, modeloViejo: !!caso.modeloViejo,
  });
  for (const m of estado.historial) burbuja(m.role, m.content);
  pintarFicha();
  pintarAvisos();
  $("#ir-2").disabled = !estado.completo;
  if (estado.completo || estado.evaluacion) habilitar(2);
  if (estado.evaluacion) pintarInforme(estado.evaluacion);
  if (estado.modelo) {
    habilitar(3);
    visor.desdePiezas(estado.modelo.modelo.piezas, estado.modelo.materiales);
    pintarInfoModelo(estado.modelo);
    if (estado.modelo.blender) pintarBlender(estado.modelo.blender);
    else sondearBlender(estado.modelo.trabajo);
  }
  const paso = caso.paso === 3 && estado.modelo ? 3 : caso.paso >= 2 && estado.evaluacion ? 2 : 1;
  for (let k = 1; k < paso; k++) document.querySelector(`.paso[data-paso="${k}"]`).classList.add("hecho");
  irA(paso);
}

function ofrecerCaso(caso) {
  const d = caso.datos || {};
  const que = [d.zona_corporal, d.nivel_amputacion].filter(Boolean).join(" · ") || "entrevista empezada";
  const hasta = caso.modelo ? "modelo 3D" : caso.evaluacion ? "informe de viabilidad" : "entrevista";
  const aviso = document.createElement("div");
  aviso.id = "aviso-caso";
  aviso.className = "aviso-caso";
  aviso.setAttribute("role", "status");
  aviso.innerHTML = `
    <div class="aviso-caso-texto">
      <strong>Tienes un caso sin terminar</strong>
      <span>${esc(que)} · llegaste hasta: ${hasta} · guardado ${esc(haceCuanto(caso.guardado))}</span>
    </div>
    <button class="btn btn-acento" id="caso-continuar">Continuar el caso</button>
    <button class="btn" id="caso-descartar">Empezar uno nuevo</button>`;
  $("main").prepend(aviso);
  $("#caso-continuar").onclick = () => { aviso.remove(); restaurar(caso); };
  $("#caso-descartar").onclick = () => { aviso.remove(); borrarCaso(); $("#texto").focus(); };
}

$("#nuevo-caso").addEventListener("click", () => {
  const hayCaso = estado.historial.length || leerCaso();
  if (hayCaso && !confirm("¿Empezar un caso nuevo? Se borrará el caso actual guardado en este navegador.")) return;
  borrarCaso();
  location.reload();
});

const casoGuardado = leerCaso();
if (casoGuardado) ofrecerCaso(casoGuardado);
