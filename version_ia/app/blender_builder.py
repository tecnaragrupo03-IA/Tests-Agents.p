"""Genera un script de Blender (bpy) a partir del modelo del Agente 3 y lo ejecuta sin interfaz."""
from __future__ import annotations

import glob
import json
import os
import shutil
import subprocess
from pathlib import Path

SCRIPT_TEMPLATE = r'''# Script generado por el Taller de Protesis (Agente 3).
# Uso en Blender: pestaña Scripting > Abrir este archivo > Ejecutar.
# Sin interfaz:  blender -b --factory-startup -P este_script.py -- <carpeta_salida>
import json
import math
import os
import sys

import bpy
from mathutils import Vector

DATA = json.loads(__DATA__)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_DIR = argv[0] if argv else None


def limpiar_escena():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    for coleccion in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for item in list(coleccion):
            coleccion.remove(item)


def crear_materiales():
    mats = {}
    for nombre, (color, metalico, rugosidad) in DATA["materiales"].items():
        mat = bpy.data.materials.new(nombre)
        if mat.node_tree is None:
            mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Metallic"].default_value = metalico
        bsdf.inputs["Roughness"].default_value = rugosidad
        mat.diffuse_color = (*color, 1.0)
        mats[nombre] = mat
    return mats


def crear_pieza(p, mats):
    loc = (p["posicion"]["x"], p["posicion"]["y"], p["posicion"]["z"])
    rot = tuple(math.radians(p["rotacion_grados"][k]) for k in "xyz")
    r = max(p["radio"], 0.0005)
    forma = p["forma"]
    if forma == "cilindro":
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=r, depth=max(p["longitud"], 0.0005), location=loc, rotation=rot)
    elif forma == "cono":
        bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=r, radius2=max(p["radio2"], 0.0), depth=max(p["longitud"], 0.0005), location=loc, rotation=rot)
    elif forma == "esfera":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=20, radius=r, location=loc, rotation=rot)
    elif forma == "caja":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
        t = p["tamano"]
        bpy.context.object.scale = (max(t["x"], 0.0005), max(t["y"], 0.0005), max(t["z"], 0.0005))
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bev = bpy.context.object.modifiers.new("Bisel", "BEVEL")
        bev.width = min(t["x"], t["y"], t["z"]) * 0.15
        bev.segments = 3
    elif forma == "toroide":
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=max(p["radio2"], 0.0005), location=loc, rotation=rot)
    else:
        return None
    obj = bpy.context.object
    obj.name = p["nombre"][:60]
    if forma != "caja":
        bpy.ops.object.shade_smooth()
    obj.data.materials.append(mats.get(p["material"]) or next(iter(mats.values())))
    return obj


def encuadrar(objetos):
    puntos = [o.matrix_world @ Vector(c) for o in objetos for c in o.bound_box]
    minimo = Vector((min(p.x for p in puntos), min(p.y for p in puntos), min(p.z for p in puntos)))
    maximo = Vector((max(p.x for p in puntos), max(p.y for p in puntos), max(p.z for p in puntos)))
    centro = (minimo + maximo) / 2
    tam = max((maximo - minimo).length, 0.05)

    objetivo = bpy.data.objects.new("Objetivo", None)
    objetivo.location = centro
    bpy.context.scene.collection.objects.link(objetivo)

    cam_data = bpy.data.cameras.new("Camara")
    cam_data.lens = 60
    cam = bpy.data.objects.new("Camara", cam_data)
    cam.location = centro + Vector((tam * 1.25, -tam * 1.7, tam * 0.55))
    bpy.context.scene.collection.objects.link(cam)
    seguir = cam.constraints.new("TRACK_TO")
    seguir.target = objetivo
    seguir.track_axis = "TRACK_NEGATIVE_Z"
    seguir.up_axis = "UP_Y"
    bpy.context.scene.camera = cam

    for nombre, pos, energia, color in (
        ("Clave", (tam * 1.5, -tam * 1.2, tam * 1.8), 450, (1.0, 0.95, 0.9)),
        ("Relleno", (-tam * 1.6, -tam * 0.8, tam * 0.8), 180, (0.85, 0.9, 1.0)),
        ("Contra", (0, tam * 1.8, tam * 1.5), 350, (1.0, 0.8, 0.6)),
    ):
        luz_data = bpy.data.lights.new(nombre, "AREA")
        luz_data.energy = energia * tam * tam
        luz_data.size = tam
        luz_data.color = color
        luz = bpy.data.objects.new(nombre, luz_data)
        luz.location = centro + Vector(pos)
        bpy.context.scene.collection.objects.link(luz)
        c = luz.constraints.new("TRACK_TO")
        c.target = objetivo
        c.track_axis = "TRACK_NEGATIVE_Z"
        c.up_axis = "UP_Y"


def configurar_render(motor):
    escena = bpy.context.scene
    escena.render.engine = motor
    escena.render.resolution_x = 720
    escena.render.resolution_y = 720
    escena.render.film_transparent = True
    escena.render.image_settings.file_format = "PNG"
    escena.render.image_settings.color_mode = "RGBA"
    if escena.world is None:
        escena.world = bpy.data.worlds.new("Mundo")
    escena.world.color = (0.05, 0.055, 0.06)
    if motor == "CYCLES":
        escena.cycles.samples = 32
        escena.cycles.use_denoising = True


def main():
    bpy.context.preferences.filepaths.save_version = 0
    limpiar_escena()
    mats = crear_materiales()
    objetos = [o for o in (crear_pieza(p, mats) for p in DATA["piezas"]) if o]
    if not objetos:
        raise SystemExit("El modelo no tiene piezas")
    encuadrar(objetos)

    if not OUT_DIR:
        print("Escena creada:", DATA["titulo"])
        return

    os.makedirs(OUT_DIR, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objetos:
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT_DIR, "protesis.glb"), export_format="GLB", use_selection=True)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT_DIR, "protesis.blend"))

    # Cycles en CPU funciona en cualquier equipo; EEVEE es más rápido pero exige una GPU compatible.
    motor = argv[1] if len(argv) > 1 else "CYCLES"
    configurar_render(motor)
    bpy.context.scene.render.filepath = os.path.join(OUT_DIR, "render.png")
    bpy.ops.render.render(write_still=True)
    print("Render completado con", motor)


main()
'''


def generar_script(modelo: dict, materiales: dict) -> str:
    data = {
        "titulo": modelo["titulo"],
        "piezas": modelo["piezas"],
        "materiales": {k: [list(v[0]), v[1], v[2]] for k, v in materiales.items()},
    }
    return SCRIPT_TEMPLATE.replace("__DATA__", repr(json.dumps(data, ensure_ascii=False)))


def buscar_blender() -> str | None:
    ruta = os.environ.get("BLENDER_PATH")
    if ruta and Path(ruta).is_file():
        return ruta
    encontrado = shutil.which("blender")
    if encontrado:
        return encontrado
    candidatos = sorted(
        glob.glob(r"C:\Program Files\Blender Foundation\Blender*\blender.exe")
        + glob.glob("/Applications/Blender.app/Contents/MacOS/Blender"),
        reverse=True,
    )
    return candidatos[0] if candidatos else None


def ejecutar_blender(script_path: Path, out_dir: Path, timeout: int = 240) -> dict:
    blender = buscar_blender()
    if not blender:
        return {"ok": False, "log": "No se encontró Blender. Define BLENDER_PATH con la ruta a blender.exe."}
    try:
        proc = subprocess.run(
            [blender, "-b", "--factory-startup", "-P", str(script_path), "--", str(out_dir),
             os.environ.get("BLENDER_ENGINE", "CYCLES")],
            capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace",
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "log": f"Blender superó el tiempo límite de {timeout} s."}
    log = (proc.stdout or "")[-4000:] + (proc.stderr or "")[-2000:]
    return {
        "ok": (out_dir / "protesis.glb").exists(),
        "render": (out_dir / "render.png").exists(),
        "log": log,
        "blender": blender,
    }
