// Fondo de gradiente que rota con el scroll para dar contraste al texto amarillo.
//
// El amarillo (#e7e513) sobre el fondo claro tiene un contraste de ~1.3:1. En vez de
// cambiar el color, una capa fija detrás del contenido oscurece suavemente (con
// --gris-medio) el borde de la pantalla donde está el texto amarillo visible.
// En cada scroll se mide dónde quedó ese texto y el gradiente gira hacia él.
// La intensidad máxima se ajusta en CSS con --gradiente-intensidad.

(() => {
    const raiz = document.documentElement;
    const reducirMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)');

    const TIEMPO_RESPUESTA = 0.55; // segundos para recorrer ~63% del camino al objetivo
    const AREA_PLENA = 0.02;       // fracción de pantalla con amarillo para llegar a la intensidad máxima
    const MARGEN = 0.03;           // gris extra alrededor del texto (fracción de la línea del gradiente)
    const ALCANCE_MAXIMO = 0.4;    // el gris pleno nunca entra más de esta fracción desde cada borde

    const capa = document.createElement('div');
    capa.className = 'fondo-gradiente';
    capa.setAttribute('aria-hidden', 'true');
    document.body.prepend(capa);

    // ---------- Detección del texto amarillo ----------

    const esAmarillo = (color) => {
        const m = color.match(/\d+(\.\d+)?/g);
        if (!m) return false;
        const [r, g, b, a = 1] = m.map(Number);
        return a > 0 && r > 190 && g > 190 && b < 100;
    };

    const fondoTransparente = (estilo) => {
        const m = estilo.backgroundColor.match(/[\d.]+/g);
        const alfa = m && m.length === 4 ? Number(m[3]) : (m ? 1 : 0);
        return alfa === 0 && estilo.backgroundImage === 'none';
    };

    // Solo importa el amarillo que se ve directamente sobre el fondo de la página:
    // dentro de bloques con fondo propio (gris oscuro, amarillo, blanco) ya tiene contraste.
    const sobreElFondo = (elemento) => {
        for (let el = elemento; el && el !== document.body; el = el.parentElement) {
            if (!fondoTransparente(getComputedStyle(el))) return false;
        }
        return true;
    };

    let textos = [];

    const buscarTextos = () => {
        textos = [];
        for (const el of document.body.querySelectorAll('*')) {
            if (el === capa || el.closest('.intro, svg, script, style, canvas')) continue;
            const nodos = [...el.childNodes].filter(
                (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()
            );
            if (!nodos.length || !esAmarillo(getComputedStyle(el).color) || !sobreElFondo(el)) continue;
            const rangos = nodos.map((nodo) => {
                const rango = document.createRange();
                rango.selectNodeContents(nodo);
                return rango;
            });
            textos.push({ el, rangos });
        }
    };

    const opacidadEfectiva = (elemento) => {
        let opacidad = 1;
        for (let el = elemento; el && el !== raiz; el = el.parentElement) {
            const estilo = getComputedStyle(el);
            if (estilo.visibility === 'hidden') return 0;
            opacidad *= Number(estilo.opacity);
            if (opacidad === 0) return 0;
        }
        return opacidad;
    };

    // ---------- Geometría ----------

    const rad = (g) => (g * Math.PI) / 180;
    const normalizar = (g) => ((g % 360) + 360) % 360;
    const diferencia = (desde, hasta) => ((hasta - desde + 540) % 360) - 180;
    const limitar = (v, min, max) => Math.min(max, Math.max(min, v));
    const suave = (v) => { const x = limitar(v, 0, 1); return x * x * (3 - 2 * x); };

    // Posición (0-1) de un punto sobre la línea de un linear-gradient de CSS
    // con ángulo `grados` en una caja de ancho×alto (0% en un extremo, 100% en el otro).
    const posicionEnLinea = (x, y, grados, ancho, alto) => {
        const ux = Math.sin(rad(grados));
        const uy = -Math.cos(rad(grados));
        const largo = Math.abs(ancho * ux) + Math.abs(alto * uy);
        return 0.5 + ((x - ancho / 2) * ux + (y - alto / 2) * uy) / largo;
    };

    // ---------- Estado ----------
    // fa/fb: intensidad (0-1) de cada extremo; pa/pb: hasta dónde entra el gris
    // pleno, medido desde su propio borde (0 = solo el borde, 0.4 = 40% hacia dentro).

    const actual = { angulo: 90, fa: 0, fb: 0, pa: 0, pb: 0 };
    const objetivo = { ...actual };

    const medir = () => {
        const ancho = window.innerWidth;
        const alto = window.innerHeight;
        const piezas = [];

        if (!raiz.classList.contains('intro-activa')) {
            for (const { el, rangos } of textos) {
                const opacidad = opacidadEfectiva(el);
                if (opacidad < 0.05) continue;
                for (const rango of rangos) {
                    for (const r of rango.getClientRects()) {
                        const izq = Math.max(r.left, 0);
                        const der = Math.min(r.right, ancho);
                        const arr = Math.max(r.top, 0);
                        const aba = Math.min(r.bottom, alto);
                        if (der <= izq || aba <= arr) continue;
                        const nx = ((izq + der) / 2 - ancho / 2) / (ancho / 2);
                        const ny = ((arr + aba) / 2 - alto / 2) / (alto / 2);
                        piezas.push({
                            peso: (der - izq) * (aba - arr) * opacidad,
                            theta: Math.atan2(nx, -ny), // 0 = arriba, sentido horario (como CSS)
                            esquinas: [[izq, arr], [der, arr], [izq, aba], [der, aba]],
                        });
                    }
                }
            }
        }

        if (!piezas.length) {
            objetivo.fa = 0;
            objetivo.fb = 0;
            return;
        }

        // Eje dominante: promedio "axial" (ángulo doble), así dos grupos en lados
        // opuestos no se anulan y el gradiente oscurece ambos extremos.
        let s = 0;
        let c = 0;
        for (const p of piezas) {
            s += p.peso * Math.sin(2 * p.theta);
            c += p.peso * Math.cos(2 * p.theta);
        }
        const eje = normalizar((Math.atan2(s, c) / 2) * (180 / Math.PI));

        // De las dos orientaciones equivalentes, la más cercana a la actual evita giros de 180°.
        const angulo = Math.abs(diferencia(actual.angulo, eje)) <= 90 ? eje : normalizar(eje + 180);

        // Reparto suave entre extremos: una pieza cerca del centro aporta a los dos,
        // así no cambia de lado de golpe al cruzar la mitad de la pantalla.
        let areaA = 0;
        let areaB = 0;
        let alcanceA = 0;
        let alcanceB = 0;
        for (const p of piezas) {
            const t = p.esquinas.map(([x, y]) => posicionEnLinea(x, y, angulo, ancho, alto));
            const centro = t.reduce((a, b) => a + b, 0) / t.length;
            const haciaA = suave((centro - 0.35) / 0.3);
            const pesoA = p.peso * haciaA;
            const pesoB = p.peso * (1 - haciaA);
            areaA += pesoA;
            areaB += pesoB;
            alcanceA += pesoA * (1 - Math.min(...t));
            alcanceB += pesoB * Math.max(...t);
        }

        const pantalla = ancho * alto * AREA_PLENA;
        objetivo.angulo = angulo;
        objetivo.fa = suave(areaA / pantalla);
        objetivo.fb = suave(areaB / pantalla);
        if (areaA > 0) objetivo.pa = limitar(alcanceA / areaA + MARGEN, 0, ALCANCE_MAXIMO);
        if (areaB > 0) objetivo.pb = limitar(alcanceB / areaB + MARGEN, 0, ALCANCE_MAXIMO);
    };

    const pintar = () => {
        capa.style.setProperty('--ga', `${actual.angulo.toFixed(2)}deg`);
        capa.style.setProperty('--fa', actual.fa.toFixed(3));
        capa.style.setProperty('--fb', actual.fb.toFixed(3));
        capa.style.setProperty('--pa', `${(actual.pa * 100).toFixed(2)}%`);
        capa.style.setProperty('--pb', `${(actual.pb * 100).toFixed(2)}%`);
    };

    // ---------- Bucle ----------

    let cuadro = 0;
    let ultimo = 0;
    let medirPendiente = true;

    const paso = (ahora) => {
        cuadro = 0;
        const dt = ultimo ? Math.min((ahora - ultimo) / 1000, 0.1) : 1 / 60;
        ultimo = ahora;

        if (medirPendiente) {
            medirPendiente = false;
            medir();
        }

        // Suavizado exponencial por tiempo: igual de fluido a 60 o 120 Hz.
        const k = reducirMovimiento.matches ? 1 : 1 - Math.exp(-dt / TIEMPO_RESPUESTA);

        // Si el gradiente está casi apagado, el giro no se ve: se orienta directo.
        const dAngulo = diferencia(actual.angulo, objetivo.angulo);
        if (Math.max(actual.fa, actual.fb) < 0.02) {
            actual.angulo = objetivo.angulo;
        } else {
            actual.angulo = normalizar(actual.angulo + dAngulo * k);
        }

        let pendiente = Math.abs(diferencia(actual.angulo, objetivo.angulo)) > 0.05;
        for (const clave of ['fa', 'fb', 'pa', 'pb']) {
            const d = objetivo[clave] - actual[clave];
            actual[clave] += d * k;
            if (Math.abs(d) > 0.001) pendiente = true;
        }
        pintar();

        if (pendiente) {
            cuadro = requestAnimationFrame(paso);
        } else {
            ultimo = 0;
        }
    };

    const solicitar = () => {
        medirPendiente = true;
        if (!cuadro) cuadro = requestAnimationFrame(paso);
    };

    const iniciar = () => {
        buscarTextos();
        medir();
        Object.assign(actual, objetivo);
        pintar();
    };

    window.addEventListener('scroll', solicitar, { passive: true });
    window.addEventListener('resize', solicitar);
    // La intro y otras transiciones cambian opacidades y posiciones sin scroll.
    document.addEventListener('transitionend', solicitar);
    new MutationObserver(solicitar).observe(raiz, { attributes: true, attributeFilter: ['class'] });

    iniciar();
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(solicitar);
    }
    window.addEventListener('load', solicitar);
})();
