"""Servidor web del Taller de Prótesis.

Arranque:  python -m uvicorn server:app --app-dir app --port 8000
"""
from __future__ import annotations

import json
import threading
import uuid
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import agents
from blender_builder import ejecutar_blender, generar_script

RAIZ = Path(__file__).resolve().parent.parent
SALIDAS = RAIZ / "outputs"
SALIDAS.mkdir(exist_ok=True)

app = FastAPI(title="Taller de Prótesis")

trabajos: dict[str, dict] = {}
_bloqueo = threading.Lock()


def _llamar_agente(fn, *args):
    try:
        return fn(*args).model_dump()
    except agents.AgentError as e:
        raise HTTPException(e.status, str(e))


class PeticionEntrevista(BaseModel):
    historial: list[dict]
    fijados: dict[str, str] = {}  # campos corregidos a mano en la ficha


class PeticionViabilidad(BaseModel):
    datos: dict


class PeticionModelo(BaseModel):
    datos: dict
    evaluacion: dict


@app.post("/api/agente1")
def agente1(p: PeticionEntrevista):
    return _llamar_agente(agents.entrevistar, p.historial, p.fijados)


@app.post("/api/agente2")
def agente2(p: PeticionViabilidad):
    return _llamar_agente(agents.evaluar_viabilidad, p.datos)


@app.post("/api/agente3")
def agente3(p: PeticionModelo):
    modelo = _llamar_agente(agents.modelar, p.datos, p.evaluacion)

    trabajo_id = uuid.uuid4().hex[:12]
    carpeta = SALIDAS / trabajo_id
    carpeta.mkdir(parents=True)
    script = carpeta / "protesis_blender.py"
    script.write_text(generar_script(modelo, agents.MATERIALES), encoding="utf-8")
    (carpeta / "modelo.json").write_text(json.dumps(modelo, ensure_ascii=False, indent=2), encoding="utf-8")

    with _bloqueo:
        trabajos[trabajo_id] = {"estado": "renderizando"}

    def tarea():
        resultado = ejecutar_blender(script, carpeta)
        with _bloqueo:
            trabajos[trabajo_id] = {"estado": "listo" if resultado["ok"] else "error", **resultado}

    threading.Thread(target=tarea, daemon=True).start()

    return {
        "trabajo": trabajo_id,
        "modelo": modelo,
        "materiales": {k: {"color": v[0], "metalico": v[1], "rugosidad": v[2]} for k, v in agents.MATERIALES.items()},
        "script_url": f"/salidas/{trabajo_id}/protesis_blender.py",
    }


@app.get("/api/blender/{trabajo_id}")
def estado_blender(trabajo_id: str):
    with _bloqueo:
        t = trabajos.get(trabajo_id)
    if t is None:
        raise HTTPException(404, "Trabajo no encontrado")
    base = f"/salidas/{trabajo_id}"
    respuesta = {"estado": t["estado"], "log": t.get("log", "")[-1500:]}
    if t["estado"] != "renderizando":
        respuesta.update({
            "glb_url": f"{base}/protesis.glb" if t.get("ok") else None,
            "blend_url": f"{base}/protesis.blend" if t.get("ok") else None,
            "render_url": f"{base}/render.png" if t.get("render") else None,
        })
    return respuesta


app.mount("/salidas", StaticFiles(directory=SALIDAS), name="salidas")
app.mount("/static", StaticFiles(directory=RAIZ / "static"), name="static")


@app.get("/")
def inicio():
    return FileResponse(RAIZ / "static" / "index.html")
