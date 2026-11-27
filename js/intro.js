(() => {
    const root = document.documentElement;
    const intro = document.querySelector('.intro');

    if (!root.classList.contains('intro-activa') || !intro) {
        return;
    }

    const ESCALA_LOGO = 3; // 300% del tamaño actual
    const DURACION_SALIDA = 1800;

    const logo = document.querySelector('.encabezado .logo svg');
    const subtitulo = document.querySelector('.texto-fondo-header p');
    const lineas = Array.from(document.querySelectorAll('.texto-fondo-header .linea'));
    const espacioLogo = intro.querySelector('.intro-espacio-logo');
    const espacioSubtitulo = intro.querySelector('.intro-espacio-subtitulo');
    const boton = intro.querySelector('.intro-cta');

    if ('scrollRestoration' in history) {
        history.scrollRestoration = 'manual';
    }

    let activa = true;

    const limpiarTransformaciones = () => {
        logo.style.transform = '';
        lineas.forEach((linea) => {
            linea.style.transform = '';
        });
    };

    // Mide la posición final (la actual en la página) y desplaza logo y
    // significado al centro de la pantalla, sobre los espacios reservados.
    const colocar = () => {
        if (!activa) {
            return;
        }

        window.scrollTo(0, 0);
        limpiarTransformaciones();

        const rectLogo = logo.getBoundingClientRect();
        const rectSubtitulo = subtitulo.getBoundingClientRect();
        const escala = Math.min(ESCALA_LOGO, (window.innerWidth * 0.85) / rectLogo.width);

        espacioLogo.style.height = `${rectLogo.height * escala}px`;
        espacioSubtitulo.style.height = `${rectSubtitulo.height}px`;

        const destinoLogo = espacioLogo.getBoundingClientRect();
        const destinoSubtitulo = espacioSubtitulo.getBoundingClientRect();
        const centroX = window.innerWidth / 2;

        const dxLogo = centroX - (rectLogo.left + rectLogo.width / 2);
        const dyLogo = (destinoLogo.top + destinoLogo.height / 2) - (rectLogo.top + rectLogo.height / 2);
        logo.style.transform = `translate(${dxLogo}px, ${dyLogo}px) scale(${escala})`;

        const dySubtitulo = destinoSubtitulo.top - rectSubtitulo.top;
        lineas.forEach((linea) => {
            const rect = linea.getBoundingClientRect();
            const dx = centroX - (rect.left + rect.width / 2);
            linea.style.transform = `translate(${dx}px, ${dySubtitulo}px)`;
        });

        root.classList.add('intro-lista');
    };

    colocar();
    window.addEventListener('resize', colocar);
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(colocar);
    }

    boton.addEventListener('click', () => {
        activa = false;
        window.removeEventListener('resize', colocar);

        root.classList.add('intro-saliendo');
        void logo.getBoundingClientRect(); // asegura que la transición se aplique

        limpiarTransformaciones();
        root.classList.remove('intro-activa');

        window.setTimeout(() => {
            intro.remove();
            root.classList.remove('intro-saliendo', 'intro-lista');
        }, DURACION_SALIDA);
    });
})();
