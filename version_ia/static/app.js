import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const estado = {
  historial: [],
  datos: null,
  evaluacion: null,
  modelo: null,
};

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

function pintarFicha(datos = {}) {
  $("#ficha").innerHTML = Object.entries(ETIQUETAS)
    .map(([k, et]) => `<dt>${et}</dt><dd class="${datos[k] ? "" : "vacio"}">${esc(datos[k] || "—")}</dd>`)
    .join("");
}

function burbuja(rol, texto) {
  const div = document.createElement("div");
  div.className = `msg ${rol}`;
  div.textContent = texto;
  $("#chat").appendChild(div);
  $("#chat").scrollTop = $("#chat").scrollHeight;
  return div;
}

const SALUDO = "Hola, soy el Agente 1 del taller. Te haré unas preguntas para entender qué prótesis necesitas.\n\n¿En qué parte del cuerpo querrías la prótesis? Por ejemplo: mano, antebrazo, brazo, dedos, pie, pierna por debajo o por encima de la rodilla…";
burbuja("assistant", SALUDO);
pintarFicha();

$("#form-chat").addEventListener("submit", async (e) => {
  e.preventDefault();
  const texto = $("#texto").value.trim();
  if (!texto) return;
  $("#texto").value = "";
  burbuja("user", texto);
  estado.historial.push({ role: "user", content: texto });

  const boton = $("#form-chat button");
  boton.disabled = true;
  const pensando = burbuja("assistant escribiendo", "El Agente 1 está pensando…");
  try {
    // El saludo inicial va como contexto en el primer mensaje de la persona.
    const historial = estado.historial.map((m, i) =>
      i === 0 ? { ...m, content: `(El asistente saludó: "${SALUDO}")\n\n${m.content}` } : m);
    const r = await api("/api/agente1", { historial });
    pensando.remove();
    burbuja("assistant", r.respuesta);
    estado.historial.push({ role: "assistant", content: r.respuesta });
    estado.datos = r.datos;
    pintarFicha(r.datos);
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

async function evaluar() {
  habilitar(2);
  irA(2);
  $("#informe").innerHTML = `<div class="cargando">El Agente 2 está analizando factores clínicos, biomecánicos y funcionales… (puede tardar un minuto)</div>`;
  try {
    estado.evaluacion = await api("/api/agente2", { datos: estado.datos });
    pintarInforme(estado.evaluacion);
  } catch (err) {
    estado.evaluacion = null;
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
    <circle cx="80" cy="80" r="70" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"
      stroke-dasharray="${(c * valor) / 100} ${c}"/></svg>
    <div class="medidor-valor"><div><strong>${valor}</strong><span class="mono">/ 100 viabilidad</span></div></div>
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
    </div>`;
  $("#volver-1").onclick = () => irA(1);
  if (puedeModelar) $("#ir-3").onclick = modelar;
}

/* ---------- Paso 3: modelo 3D ---------- */
let sondeo = null;

async function modelar() {
  habilitar(3);
  irA(3);
  clearInterval(sondeo);
  visor.limpiar("El Agente 3 está diseñando las piezas del modelo…");
  $("#info-modelo").innerHTML = `<div class="cargando">Modelando…</div>`;
  try {
    const r = await api("/api/agente3", { datos: estado.datos, evaluacion: estado.evaluacion });
    estado.modelo = r;
    visor.desdePiezas(r.modelo.piezas, r.materiales);
    pintarInfoModelo(r);
    sondearBlender(r.trabajo);
  } catch (err) {
    visor.limpiar("No se pudo crear el modelo");
    $("#info-modelo").innerHTML = `<div class="msg error">⚠ ${esc(err.message)}</div>
      <div class="acciones"><button class="btn" id="reintentar-3">Reintentar</button></div>`;
    $("#reintentar-3").onclick = modelar;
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
  sondeo = setInterval(async () => {
    const r = await fetch(`/api/blender/${id}`).then((x) => x.json()).catch(() => null);
    if (!r || r.estado === "renderizando") return;
    clearInterval(sondeo);
    if (estado.modelo?.trabajo !== id) return;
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
  }, 3000);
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

  renderer.setAnimationLoop(() => { controles.update(); renderer.render(escena, camara); });
  return { desdePiezas, desdeGLB, limpiar, redimensionar };
})();
