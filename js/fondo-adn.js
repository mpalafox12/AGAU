import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js";

// Fondo 3D fijo: hebra de ADN hecha de filamentos y partículas que gira con el scroll.
// Toma la geometría de ./obj/hebra.obj (2 espirales + 20 cilindros como peldaños).

const URL_MODELO = new URL("../obj/hebra.obj", import.meta.url);
const FIBRAS_POR_HEBRA = 70;
const PUNTOS_POR_FIBRA = 520;
const FIBRAS_POR_PELDANO = 6;
const PUNTOS_POR_PELDANO = 40;
const POLVO = 1400;
const URL_DAT_GUI = "https://cdn.jsdelivr.net/npm/dat.gui@0.7.9/build/dat.gui.module.js";

// Configuración editable. Con ?gui en la URL aparece un panel para ajustarla y
// descargarla como JSON; para fijar una configuración, copia sus valores aquí.
const CONFIG_INICIAL = {
    hover: {
        activo: false,
        radio: 0.32,          // radio de influencia del cursor (en pantalla, 1 = media altura)
        empuje: 0.9,          // cuánto se apartan las partículas del cursor
        temblor: 0.15,        // vibración de las partículas bajo el cursor
        crecimiento: 1.4,     // aumento de tamaño bajo el cursor
        colorHover: "#e7e513",
        seguimiento: 0.12,    // qué tan rápido sigue el efecto al cursor (0-1)
        aparicion: 0.08,      // qué tan rápido aparece/desaparece el efecto (0-1)
    },
    rotacion: {
        vueltasPorScroll: 2,  // vueltas completas de arriba a abajo de la página
        velocidadAutomatica: 0.04,
        suavizado: 0.06,
        recorridoVertical: 3,
    },
    apariencia: {
        colorLineas: "#e7e513",
        opacidadLineas: 0.55,
        colorParticulas: "#e7e513",
        opacidadParticulas: 0.9,
        tamanoParticulas: 1,
        velocidadTitileo: 1,
        opacidadPolvo: 1,
    },
};

const PALETA_POLVO = ["#1f9e89", "#3bb07a", "#7cc46a", "#e06a10"];

const reducirMovimiento = window.matchMedia("(prefers-reduced-motion: reduce)");

// ---------- OBJ ----------

function leerObj(texto) {
    const vertices = [];
    const objetos = [];
    let actual = null;

    for (const linea of texto.split("\n")) {
        if (linea.startsWith("o ")) {
            actual = { nombre: linea.slice(2).trim(), indices: new Set() };
            objetos.push(actual);
        } else if (linea.startsWith("v ")) {
            const [, x, y, z] = linea.trim().split(/\s+/);
            vertices.push(new THREE.Vector3(+x, +y, +z));
        } else if (linea.startsWith("f ") && actual) {
            for (const parte of linea.trim().split(/\s+/).slice(1)) {
                actual.indices.add(parseInt(parte, 10) - 1);
            }
        }
    }

    return objetos.map((objeto) => ({
        nombre: objeto.nombre,
        vertices: [...objeto.indices].sort((a, b) => a - b).map((i) => vertices[i]),
    }));
}

// Las espirales son tubos con anillos de 12 vértices: el promedio de cada anillo es el eje.
function ejeDeEspiral(vertices) {
    const puntos = [];
    for (let i = 0; i + 12 <= vertices.length; i += 12) {
        const centro = new THREE.Vector3();
        for (let j = 0; j < 12; j++) {
            centro.add(vertices[i + j]);
        }
        centro.divideScalar(12);
        if (!puntos.length || puntos[puntos.length - 1].distanceTo(centro) > 0.02) {
            puntos.push(centro);
        }
    }
    return new THREE.CatmullRomCurve3(puntos);
}

// Los peldaños son cilindros: extremos = centroide ± el vértice más lejano.
function ejeDePeldano(vertices) {
    const centro = new THREE.Vector3();
    vertices.forEach((v) => centro.add(v));
    centro.divideScalar(vertices.length);

    let lejano = vertices[0];
    vertices.forEach((v) => {
        if (v.distanceToSquared(centro) > lejano.distanceToSquared(centro)) {
            lejano = v;
        }
    });

    const mitad = lejano.clone().sub(centro);
    mitad.y = 0;
    return [centro.clone().sub(mitad), centro.clone().add(mitad)];
}

// ---------- Generación ----------

const azar = (min, max) => min + Math.random() * (max - min);
const elegir = (lista) => lista[Math.floor(Math.random() * lista.length)];
// Las partículas de la hebra guardan solo una variación de brillo; el color sale de la config.
const variacion = () => {
    const l = azar(0.78, 1.04);
    return new THREE.Color(l, l, l);
};

function crearAcumulador() {
    return {
        puntos: [], colores: [], tamanos: [], fases: [], tipos: [],
        lineas: [],
    };
}

// tipo 0 = hebra (usa el color de la config), 1 = polvo (usa su propio color)
function agregarPunto(acc, p, color, tamano, tipo = 0) {
    acc.puntos.push(p.x, p.y, p.z);
    acc.tipos.push(tipo);
    acc.colores.push(color.r, color.g, color.b);
    acc.tamanos.push(tamano);
    acc.fases.push(Math.random() * Math.PI * 2);
}

function agregarSegmento(acc, a, b) {
    acc.lineas.push(a.x, a.y, a.z, b.x, b.y, b.z);
}

function fibrasDeHebra(acc, curva) {
    const muestras = curva.getSpacedPoints(PUNTOS_POR_FIBRA - 1);
    const marcos = muestras.map((p, i) => {
        const tangente = curva.getTangentAt(i / (PUNTOS_POR_FIBRA - 1));
        const radial = new THREE.Vector3(p.x, 0, p.z).normalize();
        const binormal = new THREE.Vector3().crossVectors(tangente, radial).normalize();
        const normal = new THREE.Vector3().crossVectors(binormal, tangente).normalize();
        return { normal, binormal };
    });

    for (let f = 0; f < FIBRAS_POR_HEBRA; f++) {
        const deshilachada = Math.random() < 0.22;
        const radioBase = 0.03 + Math.random() ** 2 * 0.1;
        const amplitud = deshilachada ? azar(0.25, 0.7) : azar(0.02, 0.12);
        const anguloBase = Math.random() * Math.PI * 2;
        const giro = azar(-3, 3);
        const [f1, f2, f3] = [azar(1, 4), azar(2, 7), azar(1, 5)];
        const [p1, p2, p3] = [azar(0, 6.3), azar(0, 6.3), azar(0, 6.3)];
        const colorPunto = variacion();
        const densidadPuntos = deshilachada ? 0.35 : 0.6;

        let anterior = null;
        muestras.forEach((p, i) => {
            const u = i / (PUNTOS_POR_FIBRA - 1);
            const bulto = (0.5 + 0.5 * Math.sin(u * f1 * Math.PI * 2 + p1))
                * (0.5 + 0.5 * Math.sin(u * f2 * Math.PI * 2 + p2));
            const radio = radioBase + amplitud * bulto ** 2;
            const angulo = anguloBase + giro * u * Math.PI * 2 + 0.6 * Math.sin(u * f3 * Math.PI * 2 + p3);
            const { normal, binormal } = marcos[i];

            const actual = p.clone()
                .addScaledVector(normal, Math.cos(angulo) * radio)
                .addScaledVector(binormal, Math.sin(angulo) * radio);

            if (anterior) {
                agregarSegmento(acc, anterior, actual);
            }
            if (Math.random() < densidadPuntos) {
                const chispa = Math.random() < 0.03;
                agregarPunto(acc, actual, colorPunto, chispa ? azar(2.6, 4) : azar(0.8, 1.8));
            }
            anterior = actual;
        });
    }
}

function fibrasDePeldano(acc, [inicio, fin]) {
    for (let f = 0; f < FIBRAS_POR_PELDANO; f++) {
        const desvio = new THREE.Vector3(azar(-0.05, 0.05), azar(-0.05, 0.05), azar(-0.05, 0.05));
        const fase = azar(0, 6.3);
        let anterior = null;

        for (let i = 0; i < PUNTOS_POR_PELDANO; i++) {
            const u = i / (PUNTOS_POR_PELDANO - 1);
            const ondulacion = Math.sin(u * Math.PI) * 0.06 * Math.sin(u * 9 + fase);
            const actual = inicio.clone().lerp(fin, u)
                .add(desvio)
                .add(new THREE.Vector3(0, ondulacion, ondulacion));

            if (anterior) {
                agregarSegmento(acc, anterior, actual);
            }
            if (Math.random() < 0.4) {
                agregarPunto(acc, actual, variacion(), azar(0.7, 1.4));
            }
            anterior = actual;
        }
    }
}

function polvo(acc, altura) {
    for (let i = 0; i < POLVO; i++) {
        const radio = 1.5 + Math.random() ** 0.6 * 6;
        const angulo = Math.random() * Math.PI * 2;
        const p = new THREE.Vector3(
            Math.cos(angulo) * radio,
            azar(-1, altura + 1),
            Math.sin(angulo) * radio,
        );
        agregarPunto(acc, p, new THREE.Color(elegir(PALETA_POLVO)), azar(0.6, 1.6), 1);
    }
}

// ---------- Materiales ----------

function materialPuntos() {
    return new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
            uTiempo: { value: 0 },
            uPixeles: { value: Math.min(window.devicePixelRatio, 1.75) },
            uMouse: { value: new THREE.Vector2(10, 10) },
            uFuerza: { value: 0 },
            uAspecto: { value: 1 },
            uRadio: { value: 0.32 },
            uEmpuje: { value: 0.9 },
            uTemblor: { value: 0.15 },
            uCrecimiento: { value: 1.4 },
            uColorHover: { value: new THREE.Color() },
            uColorParticulas: { value: new THREE.Color() },
            uOpacidad: { value: 0.9 },
            uOpacidadPolvo: { value: 1 },
            uTamano: { value: 1 },
            uTiempoTitileo: { value: 0 },
        },
        vertexShader: /* glsl */ `
            attribute float tamano;
            attribute float fase;
            attribute float tipo;
            varying vec3 vColor;
            varying float vAlfa;
            uniform float uTiempo;
            uniform float uTiempoTitileo;
            uniform float uPixeles;
            uniform vec2 uMouse;
            uniform float uFuerza;
            uniform float uAspecto;
            uniform float uRadio;
            uniform float uEmpuje;
            uniform float uTemblor;
            uniform float uCrecimiento;
            uniform vec3 uColorHover;
            uniform vec3 uColorParticulas;
            uniform float uOpacidad;
            uniform float uOpacidadPolvo;
            uniform float uTamano;

            void main() {
                float brillo = 0.55 + 0.45 * sin(uTiempoTitileo * (1.2 + fract(fase) * 1.6) + fase);
                vec4 posicion = modelViewMatrix * vec4(position, 1.0);

                // distancia en pantalla al cursor (corrigiendo el aspecto)
                vec4 clip = projectionMatrix * posicion;
                vec2 delta = (clip.xy / clip.w - uMouse) * vec2(uAspecto, 1.0);
                float distancia = length(delta);
                float influencia = smoothstep(uRadio, 0.0, distancia) * uFuerza;
                vec2 direccion = distancia > 0.0001 ? delta / distancia : vec2(0.0);

                // se apartan del cursor con un leve temblor
                float temblor = sin(uTiempo * 6.0 + fase * 3.0) * uTemblor;
                posicion.xy += direccion * influencia * (uEmpuje + temblor);

                vec3 base = mix(uColorParticulas * color, color, tipo);
                vColor = mix(base, uColorHover, influencia);
                vAlfa = mix(brillo, 1.0, influencia) * uOpacidad * mix(1.0, uOpacidadPolvo, tipo);

                gl_PointSize = tamano * uTamano * (1.0 + influencia * uCrecimiento) * uPixeles * (28.0 / -posicion.z);
                gl_Position = projectionMatrix * posicion;
            }
        `,
        fragmentShader: /* glsl */ `
            varying vec3 vColor;
            varying float vAlfa;

            void main() {
                float d = length(gl_PointCoord - 0.5);
                float alfa = smoothstep(0.5, 0.0, d) * vAlfa;
                if (alfa < 0.01) discard;
                gl_FragColor = vec4(vColor, alfa);
                #include <colorspace_fragment>
            }
        `,
        vertexColors: true,
    });
}

// ---------- Escena ----------

async function iniciar() {
    const lienzo = document.createElement("canvas");
    lienzo.className = "fondo-adn";
    lienzo.setAttribute("aria-hidden", "true");
    document.body.prepend(lienzo);

    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true });
    } catch {
        lienzo.remove();
        return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setClearColor(0x000000, 0);

    const escena = new THREE.Scene();
    const camara = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    camara.position.set(0, 0, 13);

    const texto = await fetch(URL_MODELO).then((r) => r.text());
    const objetos = leerObj(texto);

    const acc = crearAcumulador();
    let alturaMaxima = 0;
    objetos.forEach(({ nombre, vertices }) => {
        vertices.forEach((v) => { alturaMaxima = Math.max(alturaMaxima, v.y); });
        if (nombre.startsWith("Spiral")) {
            fibrasDeHebra(acc, ejeDeEspiral(vertices));
        } else if (nombre.startsWith("Cylinder")) {
            fibrasDePeldano(acc, ejeDePeldano(vertices));
        }
    });
    polvo(acc, alturaMaxima);

    const geometriaLineas = new THREE.BufferGeometry();
    geometriaLineas.setAttribute("position", new THREE.Float32BufferAttribute(acc.lineas, 3));
    const materialLineas = new THREE.LineBasicMaterial({
        transparent: true,
        depthWrite: false,
    });
    const lineas = new THREE.LineSegments(geometriaLineas, materialLineas);

    const geometriaPuntos = new THREE.BufferGeometry();
    geometriaPuntos.setAttribute("position", new THREE.Float32BufferAttribute(acc.puntos, 3));
    geometriaPuntos.setAttribute("color", new THREE.Float32BufferAttribute(acc.colores, 3));
    geometriaPuntos.setAttribute("tamano", new THREE.Float32BufferAttribute(acc.tamanos, 1));
    geometriaPuntos.setAttribute("fase", new THREE.Float32BufferAttribute(acc.fases, 1));
    geometriaPuntos.setAttribute("tipo", new THREE.Float32BufferAttribute(acc.tipos, 1));
    const material = materialPuntos();
    const puntos = new THREE.Points(geometriaPuntos, material);

    // hebra: centrada en su eje vertical
    const hebra = new THREE.Group();
    hebra.add(lineas, puntos);
    hebra.position.y = -alturaMaxima / 2;

    // giro con el scroll, recto y centrado
    const giro = new THREE.Group();
    giro.add(hebra);
    escena.add(giro);

    const ajustar = () => {
        const ancho = window.innerWidth;
        const alto = window.innerHeight;
        renderer.setSize(ancho, alto, false);
        camara.aspect = ancho / alto;
        camara.updateProjectionMatrix();
        material.uniforms.uAspecto.value = camara.aspect;
        giro.scale.setScalar(ancho < 760 ? 0.85 : 1);
    };
    ajustar();
    window.addEventListener("resize", ajustar);

    const progresoScroll = () => {
        const maximo = document.documentElement.scrollHeight - window.innerHeight;
        return maximo > 0 ? window.scrollY / maximo : 0;
    };

    // cursor en coordenadas de pantalla (-1..1); la fuerza se apaga al salir de la ventana
    const mouse = new THREE.Vector2(10, 10);
    const mouseSuave = new THREE.Vector2(10, 10);
    let fuerzaObjetivo = 0;
    window.addEventListener("pointermove", (evento) => {
        mouse.set(
            (evento.clientX / window.innerWidth) * 2 - 1,
            -(evento.clientY / window.innerHeight) * 2 + 1,
        );
        if (material.uniforms.uFuerza.value < 0.01) {
            mouseSuave.copy(mouse);
        }
        fuerzaObjetivo = 1;
    }, { passive: true });
    document.documentElement.addEventListener("pointerleave", () => { fuerzaObjetivo = 0; });
    window.addEventListener("blur", () => { fuerzaObjetivo = 0; });

    const config = structuredClone(CONFIG_INICIAL);
    const u = material.uniforms;

    // la rotación automática se acumula para que cambiar su velocidad no haga saltar la hebra
    let giroAutomatico = 0;
    let rotacion = progresoScroll() * Math.PI * 2 * config.rotacion.vueltasPorScroll;
    let desplazamiento = 0;
    let tiempoTitileo = 0;
    const reloj = new THREE.Clock();

    renderer.setAnimationLoop(() => {
        const delta = Math.min(reloj.getDelta(), 0.1);
        const tiempo = reloj.elapsedTime;
        const progreso = progresoScroll();
        const quieto = reducirMovimiento.matches;
        const { hover, rotacion: rot, apariencia } = config;

        if (!quieto) {
            giroAutomatico += delta * rot.velocidadAutomatica;
            tiempoTitileo += delta * apariencia.velocidadTitileo;
        }
        const objetivo = progreso * Math.PI * 2 * rot.vueltasPorScroll + giroAutomatico;
        const objetivoY = (progreso - 0.5) * rot.recorridoVertical;
        const suavizado = quieto ? 1 : rot.suavizado;
        rotacion += (objetivo - rotacion) * suavizado;
        desplazamiento += (objetivoY - desplazamiento) * suavizado;

        giro.rotation.y = rotacion;
        giro.position.y = desplazamiento;
        u.uTiempo.value = quieto ? 0 : tiempo;
        u.uTiempoTitileo.value = tiempoTitileo;

        // interacción con el cursor
        mouseSuave.lerp(mouse, hover.seguimiento);
        u.uMouse.value.copy(mouseSuave);
        const fuerzaFinal = hover.activo ? fuerzaObjetivo : 0;
        u.uFuerza.value += (fuerzaFinal - u.uFuerza.value) * hover.aparicion;
        u.uRadio.value = hover.radio;
        u.uEmpuje.value = hover.empuje;
        u.uTemblor.value = hover.temblor;
        u.uCrecimiento.value = hover.crecimiento;
        u.uColorHover.value.set(hover.colorHover);

        // apariencia
        u.uColorParticulas.value.set(apariencia.colorParticulas);
        u.uOpacidad.value = apariencia.opacidadParticulas;
        u.uTamano.value = apariencia.tamanoParticulas;
        u.uOpacidadPolvo.value = apariencia.opacidadPolvo;
        materialLineas.color.set(apariencia.colorLineas);
        materialLineas.opacity = apariencia.opacidadLineas;

        renderer.render(escena, camara);
    });

    requestAnimationFrame(() => lienzo.classList.add("visible"));

    if (new URLSearchParams(window.location.search).has("gui")) {
        crearPanel(config).catch((error) => {
            console.warn("No se pudo cargar el panel dat.gui:", error);
        });
    }
}

// ---------- Panel de control (solo con ?gui) ----------

// Copia los valores de origen sobre destino conservando las claves conocidas.
function aplicarConfig(destino, origen) {
    Object.keys(destino).forEach((clave) => {
        if (!origen || !(clave in origen)) {
            return;
        }
        if (typeof destino[clave] === "object") {
            aplicarConfig(destino[clave], origen[clave]);
        } else if (typeof origen[clave] === typeof destino[clave]) {
            destino[clave] = origen[clave];
        }
    });
}

function refrescarPanel(gui) {
    gui.__controllers.forEach((controlador) => controlador.updateDisplay());
    Object.values(gui.__folders).forEach(refrescarPanel);
}

function descargarJson(config) {
    const blob = new Blob([JSON.stringify(config, null, 4)], { type: "application/json" });
    const enlace = document.createElement("a");
    enlace.href = URL.createObjectURL(blob);
    enlace.download = "fondo-adn-config.json";
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
}

function cargarJson(config, gui) {
    const entrada = document.createElement("input");
    entrada.type = "file";
    entrada.accept = "application/json,.json";
    entrada.addEventListener("change", async () => {
        const archivo = entrada.files[0];
        if (!archivo) {
            return;
        }
        try {
            aplicarConfig(config, JSON.parse(await archivo.text()));
            refrescarPanel(gui);
        } catch (error) {
            console.warn("JSON de configuración inválido:", error);
        }
    });
    entrada.click();
}

async function crearPanel(config) {
    const { GUI } = await import(URL_DAT_GUI);
    const gui = new GUI({ width: 300 });
    gui.domElement.parentElement.classList.add("panel-adn");

    const hover = gui.addFolder("Hover de partículas");
    hover.add(config.hover, "activo").name("Activado");
    hover.add(config.hover, "radio", 0.02, 1, 0.01).name("Radio");
    hover.add(config.hover, "empuje", 0, 3, 0.01).name("Empuje");
    hover.add(config.hover, "temblor", 0, 1, 0.01).name("Temblor");
    hover.add(config.hover, "crecimiento", 0, 5, 0.05).name("Crecimiento");
    hover.addColor(config.hover, "colorHover").name("Color en hover");
    hover.add(config.hover, "seguimiento", 0.01, 1, 0.01).name("Seguimiento cursor");
    hover.add(config.hover, "aparicion", 0.01, 1, 0.01).name("Aparición");
    hover.open();

    const rotacion = gui.addFolder("Rotación");
    rotacion.add(config.rotacion, "vueltasPorScroll", 0, 8, 0.1).name("Vueltas por scroll");
    rotacion.add(config.rotacion, "velocidadAutomatica", 0, 1, 0.01).name("Velocidad automática");
    rotacion.add(config.rotacion, "suavizado", 0.01, 1, 0.01).name("Suavizado");
    rotacion.add(config.rotacion, "recorridoVertical", 0, 10, 0.1).name("Recorrido vertical");
    rotacion.open();

    const apariencia = gui.addFolder("Apariencia");
    apariencia.addColor(config.apariencia, "colorLineas").name("Color líneas");
    apariencia.add(config.apariencia, "opacidadLineas", 0, 1, 0.01).name("Opacidad líneas");
    apariencia.addColor(config.apariencia, "colorParticulas").name("Color partículas");
    apariencia.add(config.apariencia, "opacidadParticulas", 0, 1, 0.01).name("Opacidad partículas");
    apariencia.add(config.apariencia, "tamanoParticulas", 0.1, 4, 0.05).name("Tamaño partículas");
    apariencia.add(config.apariencia, "velocidadTitileo", 0, 5, 0.05).name("Velocidad titileo");
    apariencia.add(config.apariencia, "opacidadPolvo", 0, 1, 0.01).name("Opacidad polvo");

    const acciones = {
        descargar: () => descargarJson(config),
        cargar: () => cargarJson(config, gui),
        restablecer: () => {
            aplicarConfig(config, CONFIG_INICIAL);
            refrescarPanel(gui);
        },
    };
    gui.add(acciones, "descargar").name("⬇ Descargar JSON");
    gui.add(acciones, "cargar").name("⬆ Cargar JSON");
    gui.add(acciones, "restablecer").name("↺ Restablecer");
}

iniciar().catch((error) => {
    console.warn("No se pudo cargar el fondo 3D de ADN:", error);
});
