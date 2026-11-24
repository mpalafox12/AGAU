const linkScrambleCharacters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

document.querySelectorAll('.navegacion a, .menu-desplegable a').forEach((link) => {
    const textTarget = link.querySelector('.link-label') || link;
    const originalText = textTarget.textContent.trim();
    link.setAttribute('aria-label', originalText);

    const scramble = () => {
        textTarget.textContent = Array.from(originalText, (character) => {
            if (/\s/.test(character)) {
                return character;
            }

            const randomIndex = Math.floor(Math.random() * linkScrambleCharacters.length);
            return linkScrambleCharacters[randomIndex];
        }).join('');
    };

    let scrambleInterval;
    const startScrambling = () => {
        if (scrambleInterval) {
            return;
        }

        scramble();
        scrambleInterval = window.setInterval(scramble, 100);
    };

    const restore = () => {
        window.clearInterval(scrambleInterval);
        scrambleInterval = undefined;
        textTarget.textContent = originalText;
    };

    link.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'mouse') {
            startScrambling();
        }
    });
    link.addEventListener('pointerleave', restore);
    link.addEventListener('focus', startScrambling);
    link.addEventListener('blur', restore);
});

document.querySelectorAll('.texto-principal-header h1, .header-titulo-crispr h1').forEach((heading) => {
    heading.querySelectorAll('.titulo-linea').forEach((line) => {
        const parts = line.textContent.split(/(\s+)/);
        line.replaceChildren();

        parts.forEach((part) => {
            if (/^\s+$/.test(part)) {
                line.append(document.createTextNode(part));
                return;
            }

            const word = document.createElement('span');
            word.className = 'titulo-palabra';

            Array.from(part).forEach((character) => {
                const letter = document.createElement('span');
                letter.className = 'titulo-letra';
                letter.dataset.original = character;
                letter.textContent = character;
                word.append(letter);
            });

            line.append(word);
        });
    });

    let activeWord;
    let activeIndex = -1;
    let headingScrambleInterval;

    const scrambleNeighbors = () => {
        const letters = Array.from(activeWord.children);
        letters.forEach((letter, index) => {
            letter.textContent = Math.abs(index - activeIndex) <= 1
                ? linkScrambleCharacters[Math.floor(Math.random() * linkScrambleCharacters.length)]
                : letter.dataset.original;
        });
    };

    const restoreHeading = () => {
        window.clearInterval(headingScrambleInterval);
        headingScrambleInterval = undefined;
        activeWord = undefined;
        activeIndex = -1;
        heading.querySelectorAll('.titulo-letra').forEach((letter) => {
            letter.textContent = letter.dataset.original;
        });
    };

    heading.addEventListener('pointerover', (event) => {
        const letter = event.target instanceof Element
            ? event.target.closest('.titulo-letra')
            : null;

        if (!letter) {
            return;
        }

        const word = letter.parentElement;
        const index = Array.from(word.children).indexOf(letter);
        if (word === activeWord && index === activeIndex) {
            return;
        }

        activeWord = word;
        activeIndex = index;
        scrambleNeighbors();

        if (!headingScrambleInterval) {
            headingScrambleInterval = window.setInterval(scrambleNeighbors, 100);
        }
    });

    heading.addEventListener('pointerout', (event) => {
        const letter = event.target instanceof Element
            ? event.target.closest('.titulo-letra')
            : null;
        const nextLetter = event.relatedTarget instanceof Element
            ? event.relatedTarget.closest('.titulo-letra')
            : null;

        if (letter && nextLetter && letter.parentElement === nextLetter.parentElement) {
            return;
        }

        restoreHeading();
    });
});
