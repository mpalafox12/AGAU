// Fondo de gradiente que rota con el scroll para dar contraste al texto amarillo.
//
// El amarillo (#e7e513) sobre el fondo claro tiene un contraste de ~1.3:1. En vez de
// cambiar el color, una capa fija detrás del contenido oscurece (con --gris-medio)
// el borde de la pantalla donde está el texto amarillo visible y deja claro el resto.
// En cada scroll se mide dónde quedó ese texto y el gradiente gira hacia él.
//
// Sobre --gris-medio (#767674): amarillo ~3.4:1 (AA texto grande), gris oscuro ~2.7:1.

(() => {
    const raiz = document.documentElement;
    const reducirMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)');

    const SUAVIZADO = 0.12;        // qué tan rápido sigue el gradiente a su objetivo (0-1)
    const AREA_PLENA = 0.012;      // fracción de pantalla con amarillo para oscurecer al 100%
    const MARGEN = 0.04;           // gris extra alrededor del texto (fracción de la línea del gradiente)
    const ALCANCE_MAXIMO = 0.45;   // el gris nunca cubre más de esta fracción desde cada borde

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
    const suave = (v) => v * v * (3 - 2 * v);

    // Posición (0-1) de un punto sobre la línea de un linear-gradient de CSS
    // con ángulo `grados` en una caja de ancho×alto (0% en un extremo, 100% en el otro).
    const posicionEnLinea = (x, y, grados, ancho, alto) => {
        const ux = Math.sin(rad(grados));
        const uy = -Math.cos(rad(grados));
        const largo = Math.abs(ancho * ux) + Math.abs(alto * uy);
        return 0.5 + ((x - ancho / 2) * ux + (y - alto / 2) * uy) / largo;
    };

    // ---------- Estado ----------

    const actual = { angulo: 90, fa: 0, fb: 0, pa: 1, pb: 0 };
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

        let areaA = 0;
        let areaB = 0;
        let minA = 1;
        let maxB = 0;
        for (const p of piezas) {
            const t = p.esquinas.map(([x, y]) => posicionEnLinea(x, y, angulo, ancho, alto));
            const centro = t.reduce((a, b) => a + b, 0) / t.length;
            if (centro >= 0.5) {
                areaA += p.peso;
                minA = Math.min(minA, ...t);
            } else {
                areaB += p.peso;
                maxB = Math.max(maxB, ...t);
            }
        }

        const pantalla = ancho * alto * AREA_PLENA;
        objetivo.angulo = angulo;
        objetivo.fa = suave(limitar(areaA / pantalla, 0, 1));
        objetivo.fb = suave(limitar(areaB / pantalla, 0, 1));
        if (areaA) objetivo.pa = limitar(minA - MARGEN, 1 - ALCANCE_MAXIMO, 1);
        if (areaB) objetivo.pb = limitar(maxB + MARGEN, 0, ALCANCE_MAXIMO);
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

    const paso = () => {
        cuadro = 0;
        medir();

        const k = reducirMovimiento.matches ? 1 : SUAVIZADO;
        const dAngulo = diferencia(actual.angulo, objetivo.angulo);
        actual.angulo = normalizar(actual.angulo + dAngulo * k);
        let pendiente = Math.abs(dAngulo) > 0.1;
        for (const clave of ['fa', 'fb', 'pa', 'pb']) {
            const d = objetivo[clave] - actual[clave];
            actual[clave] += d * k;
            if (Math.abs(d) > 0.002) pendiente = true;
        }
        pintar();

        if (pendiente) solicitar();
    };

    const solicitar = () => {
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
