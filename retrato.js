import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js";
import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/+esm";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const MODELO_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const TOPOLOGIA_URL = "https://cdn.jsdelivr.net/gh/google-ai-edge/mediapipe@master/mediapipe/modules/face_geometry/data/canonical_face_model.obj";
const VERTICES_ROSTRO = 468;
const MAX_LADO_FOTO = 1400;
const MAX_LADO_VIDEO = 1280;
const ESCALA_ANILLO = 1.22;
const SUAVIZADO_VIDEO = 0.38;
const INTERVALO_DETECCION = 45;
const RADIO_OJO_X = 0.18;
const RADIO_OJO_Y = 0.115;

// Orden horario del óvalo facial de MediaPipe.
const CONTORNO = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365,
  379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93,
  234, 127, 162, 21, 54, 103, 67, 109
];
const TOTAL_VERTICES = VERTICES_ROSTRO + CONTORNO.length;

const entradasArchivo = document.querySelectorAll(".entrada-archivo");
const estado = document.querySelector("#estado");
const inicio = document.querySelector("#inicio");
const parametros = document.querySelector("#parametros");
const renderArea = document.querySelector("#render-area");
const controlArchivo = document.querySelector("#control-archivo");
const botonFoto = document.querySelector("#modo-foto");
const botonCamara = document.querySelector("#modo-camara");
const video = document.querySelector("#video");
const comparar = document.querySelector("#comparar");
const reiniciar = document.querySelector("#reiniciar");
const descargar = document.querySelector("#descargar");
const mostrarMalla = document.querySelector("#malla");
const idsControles = ["simetria", "elongacion", "mandibula", "ojos", "separacion"];
const controles = Object.fromEntries(idsControles.map((id) => [id, document.querySelector(`#${id}`)]));

const canvasFuente = document.createElement("canvas");
const contextoFuente = canvasFuente.getContext("2d");

let detector = null;
let modoDetector = "IMAGE";
let triangulosRostro = null;
let triangulosCompletos = null;
let landmarks = null;
let posicionesBase = null;
let uvsBase = null;
let parejasEspejo = null;
let caja = null;
let centrosOjos = null;
let renderer = null;
let escena = null;
let camara = null;
let geometria = null;
let materialRostro = null;
let mallaRostro = null;
let mallaAlambre = null;
let planoFondo = null;
let texturaFuente = null;
let comparando = false;
let modoActual = "foto";
let camaraActiva = false;
let streamCamara = null;
let idFrameVideo = null;
let ultimaDeteccion = 0;
let landmarksSuavizados = null;

iniciar();

async function iniciar() {
  try {
    actualizarEstado("Cargando detección y topología");
    const [vision, textoObj] = await Promise.all([
      FilesetResolver.forVisionTasks(WASM_URL),
      fetch(TOPOLOGIA_URL).then((respuesta) => {
        if (!respuesta.ok) throw new Error(`Topología: HTTP ${respuesta.status}`);
        return respuesta.text();
      })
    ]);

    triangulosRostro = extraerIndicesObj(textoObj);
    triangulosCompletos = crearIndicesConAnillo(triangulosRostro);
    const opciones = {
      baseOptions: { modelAssetPath: MODELO_URL, delegate: "GPU" },
      runningMode: "IMAGE",
      numFaces: 1,
      minFaceDetectionConfidence: 0.55,
      minFacePresenceConfidence: 0.55,
      minTrackingConfidence: 0.55
    };

    try {
      detector = await FaceLandmarker.createFromOptions(vision, opciones);
    } catch (errorGpu) {
      console.warn("GPU no disponible; se utilizará CPU.", errorGpu);
      opciones.baseOptions.delegate = "CPU";
      detector = await FaceLandmarker.createFromOptions(vision, opciones);
    }
    actualizarEstado("Modelo listo", "ok");
  } catch (error) {
    console.error(error);
    actualizarEstado("No se pudo cargar el modelo", "error");
  }
}

for (const entrada of entradasArchivo) entrada.addEventListener("change", cargarFotografia);
botonFoto.addEventListener("click", activarModoFoto);
botonCamara.addEventListener("click", activarModoCamara);

for (const id of idsControles) {
  controles[id].addEventListener("input", () => {
    document.querySelector(`#valor-${id}`).value = `${controles[id].value}%`;
    actualizarGeometria();
  });
}

mostrarMalla.addEventListener("change", () => {
  if (mallaAlambre) mallaAlambre.visible = mostrarMalla.checked && !comparando;
  renderizar();
});

comparar.addEventListener("pointerdown", mostrarOriginal);
comparar.addEventListener("pointerup", mostrarResultado);
comparar.addEventListener("pointerleave", mostrarResultado);
comparar.addEventListener("pointercancel", mostrarResultado);
comparar.addEventListener("keydown", (evento) => {
  if (evento.code === "Space" || evento.code === "Enter") mostrarOriginal();
});
comparar.addEventListener("keyup", mostrarResultado);

reiniciar.addEventListener("click", reiniciarControles);
descargar.addEventListener("click", descargarImagen);
window.addEventListener("pagehide", detenerCamara);

async function cargarFotografia(evento) {
  const archivo = evento.target.files?.[0];
  if (!archivo) return;
  if (!detector || !triangulosCompletos) {
    actualizarEstado("El modelo todavía está cargando", "error");
    evento.target.value = "";
    return;
  }

  await activarModoFoto(false);
  parametros.disabled = true;
  actualizarEstado("Detectando rostro");

  try {
    const bitmap = await createImageBitmap(archivo, { imageOrientation: "from-image" });
    prepararCanvas(bitmap.width, bitmap.height, MAX_LADO_FOTO);
    contextoFuente.setTransform(1, 0, 0, 1, 0, 0);
    contextoFuente.drawImage(bitmap, 0, 0, canvasFuente.width, canvasFuente.height);
    bitmap.close();

    await establecerModoDetector("IMAGE");
    const resultado = detector.detect(canvasFuente);
    const puntos = resultado.faceLandmarks[0]?.slice(0, VERTICES_ROSTRO) ?? null;
    if (!puntos || puntos.length < VERTICES_ROSTRO) {
      actualizarEstado("No se detectó un rostro frontal", "error");
      return;
    }

    landmarks = puntos;
    construirEscena();
    parametros.disabled = false;
    inicio.hidden = true;
    actualizarEstado(`${VERTICES_ROSTRO} vértices · ${triangulosCompletos.length / 3} triángulos`, "ok");
  } catch (error) {
    console.error(error);
    actualizarEstado("No fue posible procesar la fotografía", "error");
  } finally {
    for (const entrada of entradasArchivo) entrada.value = "";
  }
}

async function activarModoFoto(limpiar = true) {
  detenerCamara();
  modoActual = "foto";
  botonFoto.classList.add("activo");
  botonCamara.classList.remove("activo");
  controlArchivo.hidden = false;
  if (limpiar) {
    liberarEscena();
    renderArea.replaceChildren();
    parametros.disabled = true;
    inicio.hidden = false;
    actualizarEstado(detector ? "Selecciona una fotografía" : "Preparando modelo facial", detector ? "ok" : "");
  }
  if (detector) await establecerModoDetector("IMAGE");
}

async function activarModoCamara() {
  if (!detector || !triangulosCompletos) {
    actualizarEstado("El modelo todavía está cargando", "error");
    return;
  }

  detenerCamara();
  liberarEscena();
  renderArea.replaceChildren();
  parametros.disabled = true;
  inicio.hidden = true;
  modoActual = "camara";
  botonCamara.classList.add("activo");
  botonFoto.classList.remove("activo");
  controlArchivo.hidden = true;
  actualizarEstado("Solicitando acceso a cámara");

  try {
    await establecerModoDetector("VIDEO");
    streamCamara = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    video.srcObject = streamCamara;
    await new Promise((resolve) => video.addEventListener("loadedmetadata", resolve, { once: true }));
    await video.play();

    prepararCanvas(video.videoWidth, video.videoHeight, MAX_LADO_VIDEO);
    renderArea.replaceChildren(canvasFuente);
    camaraActiva = true;
    landmarksSuavizados = null;
    ultimaDeteccion = 0;
    actualizarEstado("Buscando rostro");
    solicitarSiguienteFrame();
  } catch (error) {
    console.error(error);
    detenerCamara();
    actualizarEstado("No se pudo abrir la cámara", "error");
    inicio.hidden = false;
  }
}

function solicitarSiguienteFrame() {
  if (!camaraActiva) return;
  if ("requestVideoFrameCallback" in video) idFrameVideo = video.requestVideoFrameCallback(procesarFrameVideo);
  else idFrameVideo = requestAnimationFrame(procesarFrameVideo);
}

function procesarFrameVideo(ahora) {
  if (!camaraActiva || video.readyState < 2) return;

  // El canvas fuente ya queda espejado; geometría, textura y descarga usan el mismo sistema.
  contextoFuente.setTransform(-1, 0, 0, 1, canvasFuente.width, 0);
  contextoFuente.drawImage(video, 0, 0, canvasFuente.width, canvasFuente.height);
  contextoFuente.setTransform(1, 0, 0, 1, 0, 0);
  if (texturaFuente) texturaFuente.needsUpdate = true;

  if (ahora - ultimaDeteccion >= INTERVALO_DETECCION) {
    ultimaDeteccion = ahora;
    const resultado = detector.detectForVideo(video, ahora);
    const detectados = resultado.faceLandmarks[0]?.slice(0, VERTICES_ROSTRO);
    if (detectados?.length === VERTICES_ROSTRO) {
      const reflejados = detectados.map((punto) => ({ x: 1 - punto.x, y: punto.y, z: punto.z }));
      landmarksSuavizados = suavizarLandmarks(landmarksSuavizados, reflejados, SUAVIZADO_VIDEO);
      landmarks = landmarksSuavizados;

      if (!geometria) {
        construirEscena();
        parametros.disabled = false;
      } else {
        actualizarBaseDesdeLandmarks();
        actualizarGeometria();
      }
      actualizarEstado("Cámara live · rostro detectado", "ok");
    } else {
      actualizarEstado("Cámara live · buscando rostro");
    }
  }

  renderizar();
  solicitarSiguienteFrame();
}

function detenerCamara() {
  camaraActiva = false;
  if (idFrameVideo !== null) {
    if ("cancelVideoFrameCallback" in video) video.cancelVideoFrameCallback(idFrameVideo);
    else cancelAnimationFrame(idFrameVideo);
  }
  idFrameVideo = null;
  streamCamara?.getTracks().forEach((track) => track.stop());
  streamCamara = null;
  video.srcObject = null;
}

async function establecerModoDetector(modo) {
  if (!detector || modoDetector === modo) return;
  await detector.setOptions({ runningMode: modo });
  modoDetector = modo;
}

function prepararCanvas(anchoFuente, altoFuente, maximo) {
  const escala = Math.min(1, maximo / Math.max(anchoFuente, altoFuente));
  canvasFuente.width = Math.round(anchoFuente * escala);
  canvasFuente.height = Math.round(altoFuente * escala);
  renderArea.style.setProperty("--ratio", String(canvasFuente.width / canvasFuente.height));
}

function construirEscena() {
  liberarEscena();
  actualizarBaseDesdeLandmarks();
  parejasEspejo = calcularParejasEspejo(posicionesBase, caja.cx);

  const ancho = canvasFuente.width;
  const alto = canvasFuente.height;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(ancho, alto, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderArea.replaceChildren(renderer.domElement);

  escena = new THREE.Scene();
  escena.background = new THREE.Color(0x050505);
  camara = new THREE.OrthographicCamera(0, ancho, alto, 0, 1, 3000);
  camara.position.set(0, 0, 1500);
  camara.lookAt(0, 0, 0);

  texturaFuente = new THREE.CanvasTexture(canvasFuente);
  texturaFuente.colorSpace = THREE.SRGBColorSpace;
  texturaFuente.minFilter = THREE.LinearFilter;
  texturaFuente.magFilter = THREE.LinearFilter;

  const fondoGeom = new THREE.PlaneGeometry(ancho, alto);
  const fondoMat = new THREE.MeshBasicMaterial({ map: texturaFuente, depthTest: false });
  planoFondo = new THREE.Mesh(fondoGeom, fondoMat);
  planoFondo.position.set(ancho / 2, alto / 2, -80);
  planoFondo.renderOrder = 0;
  escena.add(planoFondo);

  geometria = new THREE.BufferGeometry();
  geometria.setAttribute("position", new THREE.BufferAttribute(new Float32Array(posicionesBase), 3));
  geometria.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvsBase), 2));
  geometria.setAttribute("aPesoRostro", new THREE.BufferAttribute(crearPesosRostro(), 1));
  geometria.setIndex(new THREE.BufferAttribute(new Uint32Array(triangulosCompletos), 1));

  materialRostro = crearMaterialRostro(texturaFuente, caja.cx / ancho);
  mallaRostro = new THREE.Mesh(geometria, materialRostro);
  mallaRostro.renderOrder = 1;
  escena.add(mallaRostro);

  mallaAlambre = new THREE.Mesh(geometria, new THREE.MeshBasicMaterial({
    color: 0xc8ff2c, wireframe: true, transparent: true, opacity: 0.42, depthTest: false
  }));
  mallaAlambre.position.z = 3;
  mallaAlambre.visible = mostrarMalla.checked;
  mallaAlambre.renderOrder = 2;
  escena.add(mallaAlambre);
  actualizarGeometria();
}

function actualizarBaseDesdeLandmarks() {
  const ancho = canvasFuente.width;
  const alto = canvasFuente.height;
  posicionesBase = new Float32Array(TOTAL_VERTICES * 3);
  uvsBase = new Float32Array(TOTAL_VERTICES * 2);

  for (let i = 0; i < VERTICES_ROSTRO; i++) {
    const x = landmarks[i].x * ancho;
    const y = (1 - landmarks[i].y) * alto;
    escribirVertice(posicionesBase, i, x, y, -landmarks[i].z * ancho * 0.65);
    escribirUv(uvsBase, i, landmarks[i].x, 1 - landmarks[i].y);
  }

  caja = calcularCaja(posicionesBase);
  centrosOjos = calcularCentrosOjos(posicionesBase);

  for (let i = 0; i < CONTORNO.length; i++) {
    const interno = leerVertice(posicionesBase, CONTORNO[i]);
    const x = caja.cx + (interno.x - caja.cx) * ESCALA_ANILLO;
    const y = caja.cy + (interno.y - caja.cy) * ESCALA_ANILLO;
    const indice = VERTICES_ROSTRO + i;
    escribirVertice(posicionesBase, indice, x, y, 0);
    escribirUv(uvsBase, indice, limitar(x / ancho), limitar(y / alto));
  }

  if (geometria) {
    geometria.getAttribute("uv").array.set(uvsBase);
    geometria.getAttribute("uv").needsUpdate = true;
  }
}

function actualizarGeometria() {
  if (!geometria || !posicionesBase) return;
  const atributo = geometria.getAttribute("position");
  const simetria = numero("simetria") / 100;
  const elongacion = numero("elongacion") / 100;
  const mandibula = numero("mandibula") / 100;
  const ojos = numero("ojos") / 100;
  const separacion = numero("separacion") / 100;

  for (let i = 0; i < VERTICES_ROSTRO; i++) {
    const base = leerVertice(posicionesBase, i);
    let punto = aplicarSimetria(base, i, simetria);
    const vertical = (punto.y - caja.cy) / caja.alto;
    const pesoExtremos = 0.58 + 0.42 * Math.min(1, Math.abs(vertical) * 2);
    punto.y = caja.cy + (punto.y - caja.cy) * (1 + elongacion * pesoExtremos);

    const progresoInferior = normalizar(caja.cy - punto.y, -caja.alto * 0.06, caja.alto * 0.52);
    const pesoMandibula = smoothstep(0, 1, progresoInferior);
    punto.x = caja.cx + (punto.x - caja.cx) * (1 + mandibula * pesoMandibula);
    punto = deformarOjos(punto, ojos, separacion);
    atributo.setXYZ(i, punto.x, punto.y, 0);
  }

  // El anillo conserva su geometría original y absorbe la transición hacia la foto.
  for (let i = VERTICES_ROSTRO; i < TOTAL_VERTICES; i++) {
    const punto = leerVertice(posicionesBase, i);
    atributo.setXYZ(i, punto.x, punto.y, 0);
  }

  atributo.needsUpdate = true;
  materialRostro.uniforms.uSimetria.value = simetria;
  materialRostro.uniforms.uCentroX.value = caja.cx / canvasFuente.width;
  renderizar();
}

function aplicarSimetria(base, indice, intensidad) {
  if (intensidad === 0 || !parejasEspejo) return { ...base };
  const pareja = leerVertice(posicionesBase, parejasEspejo[indice]);
  const lado = Math.sign(base.x - caja.cx) || 1;
  const distancia = (Math.abs(base.x - caja.cx) + Math.abs(pareja.x - caja.cx)) / 2;
  return mezclarPuntos(base, {
    x: caja.cx + lado * distancia,
    y: (base.y + pareja.y) / 2,
    z: 0
  }, intensidad);
}

function deformarOjos(punto, escala, separacion) {
  let resultado = { ...punto };
  for (const centro of centrosOjos) {
    const dx = (resultado.x - centro.x) / caja.ancho;
    const dy = (resultado.y - centro.y) / caja.alto;
    const distancia = dx * dx / (RADIO_OJO_X ** 2) + dy * dy / (RADIO_OJO_Y ** 2);
    const peso = Math.exp(-distancia * 2.15);
    const factor = 1 + escala * peso;
    resultado.x = centro.x + (resultado.x - centro.x) * factor;
    resultado.y = centro.y + (resultado.y - centro.y) * factor;
    resultado.x += Math.sign(centro.x - caja.cx) * separacion * peso * caja.ancho * 0.12;
  }
  return resultado;
}

function crearMaterialRostro(textura, centroXUv) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTextura: { value: textura },
      uSimetria: { value: 0 },
      uCentroX: { value: centroXUv }
    },
    vertexShader: `
      attribute float aPesoRostro;
      varying vec2 vUv;
      varying float vPesoRostro;
      void main() {
        vUv = uv;
        vPesoRostro = aPesoRostro;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uTextura;
      uniform float uSimetria;
      uniform float uCentroX;
      varying vec2 vUv;
      varying float vPesoRostro;
      void main() {
        vec4 original = texture2D(uTextura, vUv);
        vec2 uvEspejo = vec2(2.0 * uCentroX - vUv.x, vUv.y);
        vec4 reflejo = texture2D(uTextura, uvEspejo);
        float ladoDerecho = smoothstep(uCentroX - 0.008, uCentroX + 0.018, vUv.x);
        float mezcla = uSimetria * ladoDerecho * vPesoRostro;
        gl_FragColor = mix(original, reflejo, mezcla);
      }
    `,
    side: THREE.DoubleSide,
    depthTest: false
  });
}

function crearPesosRostro() {
  const pesos = new Float32Array(TOTAL_VERTICES);
  pesos.fill(1, 0, VERTICES_ROSTRO);
  pesos.fill(0, VERTICES_ROSTRO);
  return pesos;
}

function crearIndicesConAnillo(base) {
  const resultado = [...base];
  for (let i = 0; i < CONTORNO.length; i++) {
    const siguiente = (i + 1) % CONTORNO.length;
    const interiorA = CONTORNO[i];
    const interiorB = CONTORNO[siguiente];
    const exteriorA = VERTICES_ROSTRO + i;
    const exteriorB = VERTICES_ROSTRO + siguiente;
    resultado.push(interiorA, interiorB, exteriorB, interiorA, exteriorB, exteriorA);
  }
  return resultado;
}

function calcularParejasEspejo(posiciones, centroX) {
  const parejas = new Uint16Array(VERTICES_ROSTRO);
  for (let i = 0; i < VERTICES_ROSTRO; i++) {
    const punto = leerVertice(posiciones, i);
    const objetivoX = 2 * centroX - punto.x;
    let mejor = i;
    let mejorDistancia = Infinity;
    for (let j = 0; j < VERTICES_ROSTRO; j++) {
      const candidato = leerVertice(posiciones, j);
      const dx = (candidato.x - objetivoX) / caja.ancho;
      const dy = (candidato.y - punto.y) / caja.alto;
      const distancia = dx * dx + dy * dy * 1.4;
      if (distancia < mejorDistancia) { mejorDistancia = distancia; mejor = j; }
    }
    parejas[i] = mejor;
  }
  return parejas;
}

function calcularCentrosOjos(posiciones) {
  return [promediarVertices(posiciones, [33, 133, 159, 145]), promediarVertices(posiciones, [362, 263, 386, 374])];
}

function promediarVertices(posiciones, lista) {
  const total = lista.reduce((suma, indice) => {
    const punto = leerVertice(posiciones, indice);
    suma.x += punto.x; suma.y += punto.y;
    return suma;
  }, { x: 0, y: 0 });
  return { x: total.x / lista.length, y: total.y / lista.length, z: 0 };
}

function calcularCaja(posiciones) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < VERTICES_ROSTRO; i++) {
    const punto = leerVertice(posiciones, i);
    minX = Math.min(minX, punto.x); maxX = Math.max(maxX, punto.x);
    minY = Math.min(minY, punto.y); maxY = Math.max(maxY, punto.y);
  }
  return { ancho: maxX - minX, alto: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function extraerIndicesObj(texto) {
  const resultado = [];
  for (const linea of texto.split(/\r?\n/)) {
    if (!linea.startsWith("f ")) continue;
    const vertices = linea.trim().split(/\s+/).slice(1).map((parte) => Number(parte.split("/")[0]) - 1);
    if (vertices.length < 3 || vertices.some((valor) => valor < 0 || valor >= VERTICES_ROSTRO)) continue;
    for (let i = 1; i < vertices.length - 1; i++) resultado.push(vertices[0], vertices[i], vertices[i + 1]);
  }
  if (resultado.length < 1500) throw new Error("La topología facial está incompleta.");
  return resultado;
}

function suavizarLandmarks(anteriores, nuevos, cantidad) {
  if (!anteriores) return nuevos.map((punto) => ({ ...punto }));
  return nuevos.map((punto, indice) => ({
    x: THREE.MathUtils.lerp(anteriores[indice].x, punto.x, cantidad),
    y: THREE.MathUtils.lerp(anteriores[indice].y, punto.y, cantidad),
    z: THREE.MathUtils.lerp(anteriores[indice].z, punto.z, cantidad)
  }));
}

function mostrarOriginal() {
  if (!mallaRostro || comparando) return;
  comparando = true;
  comparar.classList.add("activo");
  comparar.textContent = "Original";
  mallaRostro.visible = false;
  mallaAlambre.visible = false;
  renderizar();
}

function mostrarResultado() {
  if (!mallaRostro || !comparando) return;
  comparando = false;
  comparar.classList.remove("activo");
  comparar.textContent = "Ver original";
  mallaRostro.visible = true;
  mallaAlambre.visible = mostrarMalla.checked;
  renderizar();
}

function reiniciarControles() {
  for (const id of idsControles) {
    controles[id].value = 0;
    document.querySelector(`#valor-${id}`).value = "0%";
  }
  mostrarMalla.checked = false;
  if (mallaAlambre) mallaAlambre.visible = false;
  actualizarGeometria();
}

function descargarImagen() {
  if (!renderer) return;
  mostrarResultado();
  renderizar();
  const enlace = document.createElement("a");
  enlace.download = modoActual === "camara" ? "captura-live.png" : "retrato-alterado.png";
  enlace.href = renderer.domElement.toDataURL("image/png");
  enlace.click();
}

function renderizar() { if (renderer && escena && camara) renderer.render(escena, camara); }

function liberarEscena() {
  if (!escena) return;
  escena.traverse((objeto) => {
    objeto.geometry?.dispose();
    if (Array.isArray(objeto.material)) objeto.material.forEach((material) => material.dispose());
    else objeto.material?.dispose();
  });
  texturaFuente?.dispose();
  renderer?.dispose();
  renderer = escena = camara = geometria = materialRostro = mallaRostro = mallaAlambre = planoFondo = texturaFuente = null;
  posicionesBase = uvsBase = parejasEspejo = caja = centrosOjos = null;
}

function escribirVertice(arreglo, indice, x, y, z) {
  arreglo[indice * 3] = x; arreglo[indice * 3 + 1] = y; arreglo[indice * 3 + 2] = z;
}
function escribirUv(arreglo, indice, u, v) { arreglo[indice * 2] = u; arreglo[indice * 2 + 1] = v; }
function leerVertice(arreglo, indice) { return { x: arreglo[indice * 3], y: arreglo[indice * 3 + 1], z: arreglo[indice * 3 + 2] }; }
function mezclarPuntos(a, b, cantidad) {
  return { x: THREE.MathUtils.lerp(a.x, b.x, cantidad), y: THREE.MathUtils.lerp(a.y, b.y, cantidad), z: 0 };
}
function numero(id) { return Number(controles[id].value); }
function limitar(valor) { return Math.max(0, Math.min(1, valor)); }
function normalizar(valor, inicio, fin) { return limitar((valor - inicio) / (fin - inicio)); }
function smoothstep(inicio, fin, valor) { const t = normalizar(valor, inicio, fin); return t * t * (3 - 2 * t); }
function actualizarEstado(texto, tipo = "") { estado.textContent = texto; estado.dataset.tipo = tipo; }
