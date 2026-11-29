'use strict';

/* ============================================================
   Pic'Bird — hub : liste les jeux avec leur état
   Tous les jeux sont accessibles dès le début.
   Changement de thème dynamique au survol des cartes.
   ============================================================ */

const ICONS = {
  bird:
    '<svg viewBox="0 0 64 52" fill="none" aria-hidden="true">' +
    '<path d="M10 40c-5-3-6-10-2-14 3-3 8-4 12-2l3-9 5 8c7 1 11 5 11 11 0 9-9 15-19 15-4 0-8-1-10-3z" fill="rgba(255,255,255,0.95)"/>' +
    '<circle cx="33" cy="24" r="2.2" fill="#0a0e1a"/>' +
    '<path d="M41 22l8 3-8 4z" fill="#0a0e1a" opacity="0.8"/>' +
    '<path d="M24 46v5M31 46v5" stroke="#0a0e1a" stroke-width="2.5" stroke-linecap="round" opacity="0.7"/>' +
    '</svg>',
  table:
    '<svg viewBox="0 0 64 64" fill="none" stroke="#fff" stroke-width="2.6" aria-hidden="true">' +
    '<circle cx="32" cy="32" r="13" fill="rgba(255,255,255,0.18)"/>' +
    '<circle cx="32" cy="32" r="4.5" fill="rgba(255,255,255,0.4)" stroke="none"/>' +
    '<circle cx="32" cy="11" r="4" fill="rgba(255,255,255,0.18)"/>' +
    '<circle cx="32" cy="53" r="4" fill="rgba(255,255,255,0.18)"/>' +
    '<circle cx="11" cy="32" r="4" fill="rgba(255,255,255,0.18)"/>' +
    '<circle cx="53" cy="32" r="4" fill="rgba(255,255,255,0.18)"/>' +
    '</svg>',
  car:
    '<svg viewBox="0 0 64 64" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M24 27v-4c0-2 1-3 3-3h10c2 0 3 1 4 3l2 4" fill="rgba(255,255,255,0.18)"/>' +
    '<path d="M10 41l3-10c1-3 3-5 6-5h22c3 0 5 2 7 5l3 10" fill="rgba(255,255,255,0.18)"/>' +
    '<rect x="8" y="41" width="48" height="9" rx="4" fill="rgba(255,255,255,0.18)"/>' +
    '<circle cx="20" cy="50" r="4.5" fill="#0a0e1a"/>' +
    '<circle cx="44" cy="50" r="4.5" fill="#0a0e1a"/>' +
    '</svg>',
  chef:
    '<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">' +
    '<path d="M20 30c-6-2-9-7-8-12 1-4 5-7 9-6 2-4 6-6 11-6s9 2 11 6c4-1 8 2 9 6 1 5-2 10-8 12v6H20v-6z" fill="rgba(255,255,255,0.95)"/>' +
    '<rect x="20" y="38" width="24" height="14" rx="3" fill="rgba(255,255,255,0.55)"/>' +
    '<circle cx="27" cy="26" r="1.8" fill="#0a0e1a"/>' +
    '<circle cx="37" cy="26" r="1.8" fill="#0a0e1a"/>' +
    '<path d="M28 31q4 3 8 0" stroke="#0a0e1a" stroke-width="2" fill="none" stroke-linecap="round"/>' +
    '<path d="M46 44l6-6M50 40l4 4" stroke="rgba(255,255,255,0.8)" stroke-width="2.4" stroke-linecap="round"/>' +
    '</svg>'
};

// État actuel du thème
let currentTheme = null;
let lastThemeTimeout = null;

// Temps de transition en ms
const TRANSITION_DURATION = 500;
const HOVER_DELAY = 60; // délai avant d'appliquer le thème au survol

function setTheme(theme) {
  // Annuler les timeouts précédents
  if (lastThemeTimeout) {
    clearTimeout(lastThemeTimeout);
  }

  // Si on est déjà sur ce thème, ne rien faire
  if (currentTheme === theme) return;

  // Stocker le thème actuel
  currentTheme = theme;

  // Retirer tous les thèmes
  document.body.classList.remove('theme-bird', 'theme-table', 'theme-car', 'theme-chef');
  document.querySelector('.bg').classList.remove('theme-bird', 'theme-table', 'theme-car', 'theme-chef');

  // Appliquer le nouveau thème
  if (theme) {
    document.body.classList.add('theme-' + theme);
    document.querySelector('.bg').classList.add('theme-' + theme);
  }

  // Réinitialiser après la transition
  lastThemeTimeout = setTimeout(() => {
    // Rien à faire, juste attendre la fin de la transition
  }, TRANSITION_DURATION);
}

function resetTheme() {
  setTheme(null);
}

function renderHub() {
  const list = document.getElementById('gameList');
  list.innerHTML = '';
  const etats = Progression.parcours();
  etats.forEach((st, i) => {
    const g = st.game;
    const card = document.createElement('a');
    card.className = 'card ' + (st.cleared ? 'cleared' : 'open') + ' theme-' + g.theme;
    card.href = g.path;
    card.setAttribute('data-theme', g.theme);
    card.setAttribute('data-title', g.title);
    const badgeTxt = st.cleared ? 'Réussi' : 'Disponible';
    const badgeCls = st.cleared ? 'cleared' : 'open';
    const pct = Math.round((st.ratio || 0) * 100);
    const side = '<span class="go">' + (st.cleared ? 'Rejouer' : 'Jouer') + ' <span class="arr">→</span></span>';
    card.innerHTML =
      '<div class="top">' +
        '<div class="icon ' + g.icon + '">' + (ICONS[g.icon] || '') + '</div>' +
        '<span class="badge ' + badgeCls + '">' + badgeTxt + '</span>' +
      '</div>' +
      '<span class="num">Jeu ' + (i + 1) + '</span>' +
      '<h2>' + g.title + '</h2>' +
      '<p class="tagline">' + g.tagline + '</p>' +
      '<p class="desc">' + g.desc + '</p>' +
      '<div class="bar"><span style="width:' + pct + '%"></span></div>' +
      '<p class="detail">' + st.detail + '</p>' +
      '<div class="side">' + side + '</div>';
    list.appendChild(card);
    
    // Ajouter les événements de survol
    let hoverTimeout;
    
    card.addEventListener('mouseenter', () => {
      // Annuler le timeout précédent
      if (hoverTimeout) {
        clearTimeout(hoverTimeout);
      }
      // Appliquer le thème après un petit délai pour éviter les changements trop rapides
      hoverTimeout = setTimeout(() => {
        setTheme(g.theme);
      }, HOVER_DELAY);
    });
    
    card.addEventListener('mouseleave', () => {
      if (hoverTimeout) {
        clearTimeout(hoverTimeout);
      }
      // Réinitialiser après un délai pour permettre un changement rapide vers un autre jeu
      setTimeout(() => {
        // Vérifier si la souris est sur une autre carte
        const isHoveringAnyCard = document.querySelectorAll('.card:hover').length > 0;
        if (!isHoveringAnyCard) {
          resetTheme();
        }
      }, HOVER_DELAY);
    });
    
    // Gérer le touch pour mobile
    card.addEventListener('touchstart', () => {
      setTheme(g.theme);
    });
    
    card.addEventListener('touchend', () => {
      resetTheme();
    });
  });
  
  // résumé dans la barre du haut
  const cleared = etats.filter((s) => s.cleared).length;
  document.getElementById('stats').innerHTML =
    '<b>' + etats.length + '</b> jeux disponibles · <b>' + cleared + '</b> réussis';
}

// Réinitialiser le thème lorsque la souris quitte la liste
const gameList = document.getElementById('gameList');
gameList.addEventListener('mouseleave', () => {
  // Vérifier si on est toujours sur une carte
  const isStillHoveringCard = document.querySelectorAll('.card:hover').length > 0;
  if (!isStillHoveringCard) {
    resetTheme();
  }
});

// Gérer le cas où la souris sort rapidement de la fenêtre
document.addEventListener('mouseleave', () => {
  resetTheme();
});

document.getElementById('resetProg').addEventListener('click', () => {
  if (confirm('Effacer toute la progression (records, niveaux réussis) ?')) {
    Progression.resetProgression();
    renderHub();
  }
});

// Initialisation
renderHub();
