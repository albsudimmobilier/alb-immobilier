// ============================================================
// mon-profil-pro.js — « Mon activité pro » dans Mon espace ALB
//  • Ma fiche sur « Nos pros ALB » : photo, présentation, zones,
//    types de rendez-vous, disponibilité (enregistré tout seul et en ligne tout de suite ;
//    une nouvelle photo attend la validation de Jocelyne ; pas de coordonnées dans le texte ;
//    Jocelyne est prévenue par e-mail)
//  • Mes papiers : numéros et attestations demandés selon le métier,
//    vérifiés ensuite par Jocelyne dans Gestion du site (dont le lien
//    vers ses avis Google, affiché sur sa fiche une fois vérifié)
//  • Mon remplaçant : demander à un confrère de prendre mes
//    nouvelles demandes quand je suis indisponible (il doit accepter)
//  • Les confrères qui me demandent de les remplacer
// Besoin de : alb-connexion.js (albSupabase, albEchapper)
// ============================================================
(function () {
  'use strict';

  const e = function (t) { return albEchapper(t); };
  function el(id) { return document.getElementById(id); }
  const ZONES_PAR_DEPARTEMENT = {
    'Alpes-de-Haute-Provence': ['Digne et environs', 'Forcalquier / Haute-Provence', 'Manosque / Valensole', 'Sisteron / Serre-Ponçon', 'Ubaye'],
    'Hautes-Alpes': ['Briançonnais / Queyras', 'Buëch / Dévoluy', 'Champsaur / Valgaudemar', 'Embrunais / Serrois', 'Gap et environs'],
    'Alpes-Maritimes': ['Arrière-pays Alpes-Maritimes', 'Cannes / Grasse', 'Menton / Côte Est', 'Moyen pays / Vallée du Var', 'Nice et environs'],
    'Bouches-du-Rhône': ['Marseille et environs', "Pays d'Aix", 'Aubagne/La Ciotat', 'Étang de Berre/Martigues', "Salon/Pays d'Arles"],
    'Var': ['Toulon et environs', 'Centre Var', 'Est Var/Golfe', 'Dracénie', 'Haut Var/Verdon'],
    'Vaucluse': ['Avignon et environs', 'Carpentras / Monts de Vaucluse', 'Luberon', 'Orange / Ventoux', 'Sud Luberon / Cavaillon']
  };
  const ZONES_CONNUES = Object.keys(ZONES_PAR_DEPARTEMENT).reduce(function (t, d) { return t.concat(ZONES_PAR_DEPARTEMENT[d]); }, []);
  const DISPOS = { joignable: '🟢 Disponible', 'occupé': '🟡 Occupé en ce moment', non_disponible: '🔴 Indisponible (congés, trop de travail…)' };
  const ERREURS = {
    PHOTO_INVALIDE: 'La photo n’a pas pu être enregistrée. Réessayez.',
    CP_INVALIDE: 'Le code postal doit contenir 5 chiffres.',
    PRESENTATION_TROP_LONGUE: 'Votre présentation est un peu longue : 500 caractères au plus.',
    TROP_DE_ZONES: '15 zones au plus.',
    PAS_ENCORE_VALIDE: 'Cette option s’ouvre une fois votre profil validé par Jocelyne.',
    CONFRERE_INVALIDE: 'Ce confrère n’est pas disponible pour un remplacement.',
    DECISION_IMPOSSIBLE: 'Cette demande a déjà changé : rechargez la page.',
    FICHIER_INVALIDE: 'Le fichier n’a pas pu être enregistré. Réessayez.',
    VALEUR_MANQUANTE: 'Ce champ est vide.',
    VALEUR_TROP_LONGUE: 'C’est un peu long : 200 caractères au plus.',
    LIEN_GOOGLE_INVALIDE: 'Ce lien ne vient pas de Google. Sur Google Maps, ouvrez votre fiche, cliquez sur « Partager », puis « Copier le lien », et collez-le ici.',
    PAPIER_INCONNU: 'Ce papier n’est pas demandé pour votre métier. Rechargez la page.',
    DATE_MANQUANTE: 'Indiquez d’abord jusqu’à quand ce papier est valable.',
    DATE_INVALIDE: 'Cette date ne semble pas juste. Vérifiez la date de fin de validité.',
  };
  let fiche = null;
  let confreres = [];
  let papiers = [];
  let photoEnAttente = null; // adresse de la nouvelle photo, avant enregistrement

  function message(id, type, texte) { const m = el(id); if (!m) return; m.className = 'message visible ' + type; m.textContent = texte; }
  function erreurDe(err) {
    const t = String((err && err.message) || '');
    const code = Object.keys(ERREURS).find(function (c) { return t.indexOf(c) !== -1; });
    return code ? ERREURS[code] : 'Un petit souci technique : réessayez dans un instant.';
  }
  function dateCourte(d) { return d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : ''; }

  // ---------- Photo : réduite dans le navigateur avant l'envoi ----------
  function reduirePhoto(fichier) {
    return new Promise(function (resoudre) {
      const lecteur = new FileReader();
      lecteur.onload = function () {
        const image = new Image();
        image.onload = function () {
          // Carré centré de 500 × 500
          const cote = Math.min(image.width, image.height);
          const toile = document.createElement('canvas');
          toile.width = 500; toile.height = 500;
          toile.getContext('2d').drawImage(image, (image.width - cote) / 2, (image.height - cote) / 2, cote, cote, 0, 0, 500, 500);
          toile.toBlob(function (blob) { resoudre(blob); }, 'image/jpeg', 0.85);
        };
        image.onerror = function () { resoudre(null); };
        image.src = lecteur.result;
      };
      lecteur.onerror = function () { resoudre(null); };
      lecteur.readAsDataURL(fichier);
    });
  }

  async function changerPhoto(fichier, profilId) {
    if (!fichier) return;
    if (!/^image\//.test(fichier.type)) { message('pp-msg-fiche', 'erreur', 'Choisissez une image (photo ou logo).'); return; }
    message('pp-msg-fiche', 'info', 'Envoi de la photo…');
    const blob = await reduirePhoto(fichier);
    if (!blob) { message('pp-msg-fiche', 'erreur', 'Cette image n’a pas pu être lue. Essayez une autre photo.'); return; }
    const chemin = profilId + '/' + Date.now() + '.jpg';
    const envoi = await albSupabase.storage.from('pro-photos').upload(chemin, blob, { contentType: 'image/jpeg', upsert: false });
    if (envoi.error) { console.error('[ALB DEBUG] photo pro :', envoi.error); message('pp-msg-fiche', 'erreur', 'La photo n’a pas pu être envoyée. Réessayez.'); return; }
    photoEnAttente = albSupabase.storage.from('pro-photos').getPublicUrl(chemin).data.publicUrl;
    el('pp-apercu').innerHTML = '<img src="' + e(photoEnAttente) + '" alt="">';
    enregistrer(profilId, true);
  }

  // ---------- Télécharger sa photo ----------
  async function telechargerPhoto(bouton) {
    const url = bouton.dataset.url;
    const avant = bouton.textContent;
    bouton.disabled = true;
    bouton.textContent = 'Téléchargement…';
    try {
      const reponse = await fetch(url);
      if (!reponse.ok) throw new Error(reponse.status);
      const blob = await reponse.blob();
      const lien = document.createElement('a');
      lien.href = URL.createObjectURL(blob);
      lien.download = 'ma-photo-alb' + (blob.type.indexOf('png') !== -1 ? '.png' : '.jpg');
      document.body.appendChild(lien);
      lien.click();
      lien.remove();
      setTimeout(function () { URL.revokeObjectURL(lien.href); }, 2000);
    } catch (err) {
      console.error('[ALB DEBUG] téléchargement photo :', err);
      window.open(url, '_blank');
    }
    bouton.disabled = false;
    bouton.textContent = avant;
  }

  // ---------- Affichage ----------
  function blocFiche() {
    const f = fiche;
    const zones = f.zones || [];
    const photo = photoEnAttente || f.photo_url;
    const modes = f.modes || {};
    const etat = f.statut_verifie
      ? (f.en_ligne ? '✅ Votre fiche est en ligne sur « Nos pros ALB ». Vos changements y apparaissent tout de suite.' : '✅ Profil validé : Jocelyne va mettre votre fiche en ligne très bientôt.')
      : '⏳ Préparez votre fiche dès maintenant : elle sera visible une fois votre profil validé par Jocelyne.';
    return '<div class="pp-bloc">' +
      '<p class="pp-titre">🪪 Ma fiche sur « Nos pros ALB »</p>' +
      '<p class="pp-etat">' + etat + (f.en_ligne ? ' <a href="vitrine-pros.html" target="_blank">Voir « Nos pros ALB » →</a>' : '') + '</p>' +
      '<form id="pp-form" class="pp-form">' +
        '<div class="pp-photo"><span id="pp-apercu">' + (photo ? '<img src="' + e(photo) + '" alt="">' : '<span class="pp-sans-photo">👤</span>') + '</span>' +
          '<label class="pp-btn">📷 ' + (photo ? 'Changer la photo' : 'Ajouter une photo ou un logo') + '<input type="file" accept="image/*" id="pp-fichier" hidden></label>' +
          (photo ? '<button type="button" class="pp-btn" id="pp-telecharger" data-url="' + e(photo) + '">⬇️ Télécharger</button>' : '') +
          (photo ? '<button type="button" class="pp-btn pp-lien" id="pp-sans-photo">Retirer</button>' : '') + '</div>' +
        (f.photo_a_valider ? '<div class="pp-aide pp-attente-photo">⏳ Votre nouvelle photo est bien reçue : Jocelyne la regarde avant de la mettre en ligne. En attendant, c’est celle-ci qui s’affiche.<br><img src="' + e(f.photo_a_valider) + '" alt="Nouvelle photo en attente" style="width:64px;height:64px;object-fit:cover;border-radius:50%;margin-top:6px;"></div>' : '') +
        '<div class="pp-champ"><label for="pp-dispo">Ma disponibilité</label><select id="pp-dispo">' +
          Object.keys(DISPOS).map(function (k) { return '<option value="' + e(k) + '"' + (f.disponibilite === k ? ' selected' : '') + '>' + e(DISPOS[k]) + '</option>'; }).join('') +
        '</select><div class="pp-aide">« Indisponible » : vous ne recevez plus de nouvelles demandes (ou votre remplaçant les reçoit, voir plus bas).</div></div>' +
        '<div class="pp-champ"><label for="pp-horaires">🕒 Mes horaires de disponibilité <span class="pp-leger">(facultatif)</span></label>' +
          '<div class="pp-aide">Indiquez les jours et les plages où vous répondez aux particuliers. Ils s’affichent sur votre fiche « Nos pros ALB », pour que les particuliers sachent quand vous joindre. Exemple : lundi au vendredi 9h-12h et 14h-18h. Pas de téléphone ni d’e-mail ici : les particuliers vous contactent par la messagerie ALB.</div>' +
          '<input id="pp-horaires" maxlength="200" value="' + e(f.horaires || '') + '" placeholder="ex. Lun-ven 9h-12h et 14h-18h">' +
          '</div>' +
        '<div class="pp-champ"><span class="pp-label">Les rendez-vous que je propose</span><div class="pp-cases">' +
          '<label><input type="checkbox" id="pp-tel"' + (modes.telephone ? ' checked' : '') + '> 📞 Par téléphone</label>' +
          '<label><input type="checkbox" id="pp-visio"' + (modes.visio ? ' checked' : '') + '> 💻 En visio</label>' +
          '<label><input type="checkbox" id="pp-physique"' + (modes.physique ? ' checked' : '') + '> 🤝 En personne</label>' +
        '</div></div>' +
        '<div class="pp-champ"><label for="pp-presentation">Ma présentation <span class="pp-leger" id="pp-compteur"></span></label>' +
          '<textarea id="pp-presentation" maxlength="500" rows="4" placeholder="Votre parcours, votre façon de travailler, ce qui vous distingue…">' + e(f.presentation || '') + '</textarea></div>' +
        '<div class="pp-deux"><div class="pp-champ"><label for="pp-ville">Ville</label><input id="pp-ville" maxlength="80" value="' + e(f.ville || '') + '"></div>' +
          '<div class="pp-champ"><label for="pp-cp">Code postal</label><input id="pp-cp" inputmode="numeric" maxlength="5" value="' + e(f.code_postal || '') + '"></div></div>' +
        Object.keys(ZONES_PAR_DEPARTEMENT).map(function (dep) {
          return '<div class="pp-champ"><span class="pp-label">Mes zones d’intervention — ' + e(dep) + '</span><div class="pp-cases">' +
            ZONES_PAR_DEPARTEMENT[dep].map(function (z) {
              return '<label><input type="checkbox" class="pp-zone" value="' + e(z) + '"' + (zones.indexOf(z) !== -1 ? ' checked' : '') + '> ' + e(z) + '</label>';
            }).join('') + '</div></div>';
        }).join('') +
        '<div class="pp-champ"><label for="pp-autres">Autres zones <span class="pp-leger">— séparées par une virgule</span></label>' +
          '<input id="pp-autres" maxlength="200" value="' + e(zones.filter(function (z) { return ZONES_CONNUES.indexOf(z) === -1; }).join(', ')) + '"></div>' +
        '<p class="pp-aide">Vos numéros officiels (ORIAS, carte T…) et vos attestations s’envoient dans « Mes papiers », juste en dessous. Nom de l’entreprise ou SIRET : à changer avec Jocelyne (07 45 60 28 05).</p>' +
        '<div class="message" id="pp-msg-fiche"></div>' +
        '<button type="submit" class="bouton pp-enregistrer">💾 Enregistrer ma fiche</button>' +
      '</form></div>';
  }

  // ---------- Mes papiers ----------
  const STATUTS_PAPIER = {
    a_verifier: '<span class="pp-pastille pp-attente">⏳ Bien reçu, Jocelyne vérifie</span>',
    verifie: '<span class="pp-pastille pp-ok">✅ Vérifié</span>',
    refuse: '<span class="pp-pastille pp-non">✗ À renvoyer</span>'
  };
  // Papiers avec une date de fin de validité (assurances, RGE, carte T…)
  function joursRestants(iso) {
    const fin = new Date(iso + 'T12:00:00');
    const auj = new Date(); auj.setHours(12, 0, 0, 0);
    return Math.round((fin - auj) / 86400000);
  }
  function blocValidite(d) {
    if (!d.expire) return '';
    let alerte = '';
    if (d.statut && !d.expire_le) alerte = '<p class="pp-mot pp-alerte">⚠️ Indiquez jusqu’à quand ce papier est valable, puis cliquez « Enregistrer la date ».</p>';
    else if (d.expire_le && joursRestants(d.expire_le) < 0) alerte = '<p class="pp-mot pp-alerte">❗ Expiré depuis le ' + e(dateAvecAnnee(d.expire_le)) + ' : envoyez la nouvelle attestation.</p>';
    else if (d.expire_le && joursRestants(d.expire_le) <= 30) alerte = '<p class="pp-mot pp-alerte">⏰ Expire le ' + e(dateAvecAnnee(d.expire_le)) + ' : pensez à envoyer la nouvelle dès que vous l’avez.</p>';
    return alerte + '<div class="pp-ligne-saisie pp-validite"><label for="pp-date-' + e(d.type) + '">Valable jusqu’au</label>' +
      '<input type="date" id="pp-date-' + e(d.type) + '" value="' + e(d.expire_le || '') + '">' +
      (d.statut ? '<button type="button" class="pp-btn" data-action="papier-date" data-type="' + e(d.type) + '">Enregistrer la date</button>' : '') + '</div>';
  }
  async function enregistrerDate(type) {
    const champ = el('pp-date-' + type);
    const date = champ ? champ.value : '';
    if (!date) return { error: { message: 'DATE_MANQUANTE' } };
    return albSupabase.rpc('alb_pro_papier_date', { p_type: type, p_date: date });
  }
  // ---------- Lecture automatique de la date de fin dans un PDF ----------
  // (outil pdf.js, chargé seulement quand le pro envoie un PDF ; une photo ou un scan ne se lit pas)
  let pdfjsPret = null;
  function chargerPdfjs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsPret) return pdfjsPret;
    pdfjsPret = new Promise(function (ok, ko) {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      s.onload = function () {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        ok(window.pdfjsLib);
      };
      s.onerror = function () { pdfjsPret = null; ko(new Error('pdf.js')); };
      document.head.appendChild(s);
    });
    return pdfjsPret;
  }
  const MOIS_FR = { janvier: 1, fevrier: 2, 'février': 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, 'août': 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, 'décembre': 12 };
  // La date de fin écrite dans le document (« jusqu'au », « expire le », « fin de validité »…), ou null
  function dateFinDuTexte(texte, type) {
    const t = String(texte || '').replace(/\s+/g, ' ');
    const dates = [];
    const ajouter = function (j, m, a, index) {
      j = +j; m = +m; a = +a;
      if (a < 100) a += 2000;
      if (!(j >= 1 && j <= 31 && m >= 1 && m <= 12 && a >= 1990 && a <= 2100)) return;
      const avant = t.slice(Math.max(0, index - 60), index).toLowerCase();
      let score = 0;
      if (/(jusqu.?(au|à|a)|expir|fin de validit|[ée]ch[ée]ance|valable|valide|validit[ée]|au\s*$|terme)/.test(avant)) score += 2;
      if (/(jusqu.?(au|à|a)|expir|fin de validit)\W*$/.test(avant)) score += 3;
      if (/(n[ée]e? le|naissance|depuis|d[ée]livr|fait (à|a|le)|[ée]tabli|du\s*$|immatricul|cr[ée]ation|commencement|à la date|[àa] jour au|edition|édité)/.test(avant.slice(-30))) score -= 3;
      dates.push({ iso: a + '-' + String(m).padStart(2, '0') + '-' + String(j).padStart(2, '0'), score: score });
    };
    let r;
    const chiffres = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})\b/g;
    while ((r = chiffres.exec(t))) ajouter(r[1], r[2], r[3], r.index);
    const lettres = /\b(\d{1,2})(?:er)? (janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre) (\d{4})\b/gi;
    while ((r = lettres.exec(t))) ajouter(r[1], MOIS_FR[r[2].toLowerCase()] || MOIS_FR[r[2].toLowerCase().replace('û', 'u')], r[3], r.index);
    const fin = dates.filter(function (d) { return d.score > 0; })
      .sort(function (a, b) { return b.score - a.score || b.iso.localeCompare(a.iso); })[0];
    return fin ? fin.iso : null;
  }
  async function dateFinDuPdf(fichier, type) {
    const pdfjs = await chargerPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await fichier.arrayBuffer()) }).promise;
    let texte = '';
    for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
      const contenu = await (await doc.getPage(i)).getTextContent();
      texte += contenu.items.map(function (x) { return x.str; }).join(' ') + '\n';
    }
    return dateFinDuTexte(texte, type);
  }

  function dateAvecAnnee(iso) { return iso ? new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; }
  function papierDe(type) { return papiers.find(function (x) { return x.type === type; }) || {}; }

  function lignePapier(d) {
    const envoye = !!d.statut;
    let saisie;
    if (d.genre === 'fichier') {
      saisie = (d.nom_fichier ? '<p class="pp-aide">📎 ' + e(d.nom_fichier) + ' · envoyé le ' + e(dateCourte(d.envoye_le)) + '</p>' : '') +
        '<label class="pp-btn">📎 ' + (envoye ? 'Envoyer un nouveau fichier' : 'Choisir le fichier (PDF ou photo)') +
        '<input type="file" class="pp-papier-fichier" data-type="' + e(d.type) + '" accept="application/pdf,image/*" hidden></label>';
    } else {
      saisie = '<div class="pp-ligne-saisie"><input id="pp-papier-' + e(d.type) + '" maxlength="' + (d.type === 'avis_google' ? 500 : 200) + '" value="' + e(d.valeur || '') + '"' +
        (d.type === 'corps_metier' ? ' placeholder="Ex. : plomberie, chauffage"' : '') +
        (d.type === 'avis_google' ? ' type="url" inputmode="url" placeholder="https://maps.app.goo.gl/…"' : '') + '>' +
        '<button type="button" class="pp-btn" data-action="papier-envoyer" data-type="' + e(d.type) + '">' + (envoye ? 'Mettre à jour' : 'Envoyer') + '</button></div>';
    }
    return '<div class="pp-papier">' +
      '<p class="pp-papier-titre">' + e(d.libelle) + (d.facultatif ? ' <span class="pp-leger">— si vous en avez un</span>' : '') + ' ' + (STATUTS_PAPIER[d.statut] || '') + '</p>' +
      (d.statut === 'refuse' && d.note ? '<p class="pp-mot">💬 ' + e(d.note) + '</p>' : '') +
      blocValidite(d) + saisie + '<div class="message" id="pp-msg-papier-' + e(d.type) + '"></div></div>';
  }
  function blocPapiers() {
    if (!papiers.length) return '';
    const manquants = papiers.filter(function (d) {
      return (!d.facultatif && (!d.statut || d.statut === 'refuse')) || (d.expire && d.statut && !d.expire_le);
    }).length;
    return '<div class="pp-bloc" id="pp-papiers"><p class="pp-titre">📄 Mes papiers</p>' +
      '<p class="pp-aide">' + (manquants
        ? 'Il nous manque encore ' + manquants + ' élément' + (manquants > 1 ? 's' : '') + '. Ils restent privés : seule Jocelyne les voit, pour vérifier que tout est en règle avant de vous présenter aux particuliers.'
        : 'Merci, tout est là ✅ Seule Jocelyne voit vos papiers. Pensez à renvoyer une attestation quand elle est renouvelée.') + '</p>' +
      (papiers.some(function (d) { return d.expire; }) ? '<p class="pp-aide">📅 Pour vos assurances et certificats, la date de fin de validité est lue automatiquement dans votre PDF (pour une photo, indiquez-la vous-même) : vous serez prévenu avant qu’ils expirent.</p>' : '') +
      papiers.map(lignePapier).join('') + '</div>';
  }

  function blocRenvoi() {
    const r = fiche.mon_renvoi;
    let corps;
    if (!fiche.statut_verifie) {
      corps = '<p class="pp-aide">Disponible une fois votre profil validé par Jocelyne.</p>';
    } else if (r && r.statut === 'en_attente') {
      corps = '<p>⏳ Vous avez demandé à <strong>' + e(r.remplacant) + '</strong> de vous remplacer. En attente de sa réponse.</p>' +
        '<button type="button" class="pp-btn" data-action="annuler-renvoi">Annuler ma demande</button>';
    } else if (r && r.statut === 'accepte') {
      corps = '<p>✅ <strong>' + e(r.remplacant) + '</strong> a accepté de vous remplacer. ' +
        (fiche.disponibilite === 'non_disponible'
          ? 'Vous êtes « Indisponible » : <strong>vos nouvelles demandes lui sont envoyées</strong>.'
          : 'Dès que vous passez en « Indisponible », vos nouvelles demandes lui seront envoyées.') + '</p>' +
        '<button type="button" class="pp-btn" data-action="annuler-renvoi">Arrêter ce remplacement</button>';
    } else if (!confreres.length) {
      corps = '<p class="pp-aide">Pas encore de confrère du même métier sur ALB Immobilier. Ça viendra !</p>';
    } else {
      corps = '<p class="pp-aide">Pour vos congés ou une période chargée : un confrère de confiance prend vos nouvelles demandes pendant que vous êtes « Indisponible ». Il doit d’abord accepter.</p>' +
        '<div class="pp-champ"><label for="pp-confrere">Confrère</label><select id="pp-confrere"><option value="">— Choisissez —</option>' +
          confreres.map(function (c) {
            return '<option value="' + e(c.id) + '"' + (c.disponible ? '' : ' disabled') + '>' + e(c.nom) + (c.ville ? ' · ' + e(c.ville) : '') + (c.disponible ? '' : ' (indisponible)') + '</option>';
          }).join('') + '</select></div>' +
        '<div class="pp-champ"><label for="pp-mot">Un petit mot pour lui <span class="pp-leger">— facultatif</span></label><textarea id="pp-mot" maxlength="300" rows="2" placeholder="Ex. : je suis en congés du 1er au 15 août, merci !"></textarea></div>' +
        '<button type="button" class="pp-btn pp-oui" data-action="demander-renvoi">🔁 Lui demander de me remplacer</button>';
    }
    return '<div class="pp-bloc"><p class="pp-titre">🔁 Mon remplaçant</p>' + corps + '<div class="message" id="pp-msg-renvoi"></div></div>';
  }

  function blocDemandesRecues() {
    const liste = fiche.demandes_recues || [];
    if (!liste.length) return '';
    return '<div class="pp-bloc"><p class="pp-titre">🤝 Les confrères qui comptent sur vous</p>' +
      liste.map(function (d) {
        return '<div class="pp-demande">' +
          (d.statut === 'en_attente'
            ? '<p><strong>' + e(d.confrere) + '</strong> vous demande de le remplacer pendant qu’il est indisponible (demande du ' + e(dateCourte(d.cree_le)) + ').</p>' +
              (d.message ? '<p class="pp-mot">💬 ' + e(d.message) + '</p>' : '') +
              '<p class="pp-aide">Si vous acceptez, ses nouvelles demandes vous seront envoyées tant qu’il est « Indisponible ». Vous restez libre d’accepter ou non chaque demande.</p>' +
              '<div class="pp-boutons"><button type="button" class="pp-btn pp-oui" data-action="accepter-renvoi" data-renvoi="' + e(d.id) + '">✅ J’accepte</button>' +
              '<button type="button" class="pp-btn" data-action="refuser-renvoi" data-renvoi="' + e(d.id) + '">Je ne peux pas</button></div>'
            : '<p>✅ Vous remplacez <strong>' + e(d.confrere) + '</strong>' + (d.confrere_indisponible ? ' : il est indisponible, ses nouvelles demandes vous arrivent.' : ' quand il sera indisponible.') + '</p>' +
              '<div class="pp-boutons"><button type="button" class="pp-btn" data-action="refuser-renvoi" data-renvoi="' + e(d.id) + '">Arrêter de le remplacer</button></div>') +
          '<div class="message" id="pp-msg-' + e(d.id) + '"></div></div>';
      }).join('') + '</div>';
  }

  // Ce que le pro a déjà changé dans sa fiche sans l'enregistrer
  // (pour ne pas le perdre quand la page se redessine après l'envoi d'un papier)
  let ficheVientDEtreEnregistree = false;
  function lireBrouillon() {
    if (!el('pp-form')) return null;
    return {
      dispo: el('pp-dispo').value, horaires: el('pp-horaires').value, tel: el('pp-tel').checked, visio: el('pp-visio').checked, physique: el('pp-physique').checked,
      presentation: el('pp-presentation').value, ville: el('pp-ville').value, cp: el('pp-cp').value, autres: el('pp-autres').value,
      zones: Array.from(document.querySelectorAll('.pp-zone')).map(function (c) { return [c.value, c.checked]; })
    };
  }
  function remettreBrouillon(b) {
    if (!b || !el('pp-form')) return;
    el('pp-dispo').value = b.dispo; el('pp-horaires').value = b.horaires; el('pp-tel').checked = b.tel; el('pp-visio').checked = b.visio; el('pp-physique').checked = b.physique;
    el('pp-presentation').value = b.presentation; el('pp-ville').value = b.ville; el('pp-cp').value = b.cp; el('pp-autres').value = b.autres;
    const cases = {};
    b.zones.forEach(function (z) { cases[z[0]] = z[1]; });
    document.querySelectorAll('.pp-zone').forEach(function (c) { if (c.value in cases) c.checked = cases[c.value]; });
  }

  function dessiner(profilId) {
    const zone = el('profil-pro');
    if (!zone || !fiche) return;
    const brouillon = ficheVientDEtreEnregistree ? null : lireBrouillon();
    ficheVientDEtreEnregistree = false;
    zone.innerHTML = blocFiche() + blocPapiers() + blocRenvoi() + blocDemandesRecues();
    remettreBrouillon(brouillon);
    const compteur = function () { el('pp-compteur').textContent = '— ' + el('pp-presentation').value.length + ' / 500'; };
    el('pp-presentation').addEventListener('input', compteur); compteur();
    el('pp-fichier').addEventListener('change', function () { changerPhoto(this.files[0], profilId); });
    if (el('pp-sans-photo')) el('pp-sans-photo').addEventListener('click', function () {
      photoEnAttente = ''; el('pp-apercu').innerHTML = '<span class="pp-sans-photo">👤</span>';
      enregistrer(profilId, true);
    });
    if (el('pp-telecharger')) el('pp-telecharger').addEventListener('click', function () { telechargerPhoto(this); });
    el('pp-form').addEventListener('submit', function (ev) { ev.preventDefault(); enregistrer(profilId, false); });
    // Enregistrement tout seul : une case cochée, un choix fait, un texte terminé (quand on passe au champ suivant)
    el('pp-form').addEventListener('change', function (ev) {
      if (ev.target && ev.target.id === 'pp-fichier') return;
      clearTimeout(attenteAuto);
      attenteAuto = setTimeout(function () { enregistrer(profilId, true); }, 400);
    });
  }

  // ---------- Actions ----------
  let attenteAuto = null;
  let enregistrementEnCours = false;
  let enregistrementARefaire = false;
  const NOMS_CHAMPS = { presentation: 'votre présentation', ville: 'votre ville', zones: 'vos zones' };
  async function enregistrer(profilId, auto) {
    if (enregistrementEnCours) { enregistrementARefaire = true; return; }
    const cp = el('pp-cp').value.trim();
    if (cp && !/^[0-9]{5}$/.test(cp)) { message('pp-msg-fiche', 'erreur', ERREURS.CP_INVALIDE); return; }
    const zones = Array.from(document.querySelectorAll('.pp-zone:checked')).map(function (c) { return c.value; })
      .concat(el('pp-autres').value.split(',').map(function (z) { return z.trim(); }).filter(Boolean));
    const bouton = document.querySelector('.pp-enregistrer');
    const photoAvant = fiche.photo_a_valider || null;
    enregistrementEnCours = true;
    bouton.disabled = true;
    if (auto) message('pp-msg-fiche', 'info', 'Enregistrement…');
    const { data, error } = await albSupabase.rpc('alb_pro_modifier_fiche', { p_fiche: {
      presentation: el('pp-presentation').value.trim(), ville: el('pp-ville').value.trim(), code_postal: cp, zones: zones,
      photo_url: photoEnAttente !== null ? photoEnAttente : (fiche.photo_url || ''),
      modes: { telephone: el('pp-tel').checked, visio: el('pp-visio').checked, physique: el('pp-physique').checked },
      disponibilite: el('pp-dispo').value
    } });
    bouton.disabled = false;
    enregistrementEnCours = false;
    if (error) { console.error('[ALB DEBUG] fiche pro :', error); message('pp-msg-fiche', 'erreur', erreurDe(error)); return; }
    photoEnAttente = null;
    const { error: errHoraires } = await albSupabase.rpc('alb_pro_modifier_horaires', { p_horaires: el('pp-horaires').value.trim() });
    if (errHoraires) { console.error('[ALB DEBUG] horaires :', errHoraires); message('pp-msg-fiche', 'erreur', erreurDe(errHoraires)); return; }
    await charger();
    // La page ne se redessine que si la photo a changé (pour ne pas couper le pro en pleine saisie)
    if ((fiche.photo_a_valider || null) !== photoAvant) dessiner(profilId);
    const refuses = (data && data.refuses) || [];
    if (refuses.length) {
      message('pp-msg-fiche', 'erreur', '🚫 ' + refuses.map(function (c) { return NOMS_CHAMPS[c] || c; }).join(', ').replace(/^./, function (l) { return l.toUpperCase(); }) +
        ' : pas enregistré. Pour la sécurité de tous, pas de téléphone, d’e-mail ni de site dans votre fiche : les particuliers vous contactent par la messagerie ALB. Retirez-les et c’est réglé. Une question ? Jocelyne : 07 45 60 28 05.');
    } else if (fiche.photo_a_valider && fiche.photo_a_valider !== photoAvant) {
      message('pp-msg-fiche', 'succes', 'Merci ✅ Votre nouvelle photo est bien reçue : Jocelyne la regarde et la met en ligne très vite.');
    } else {
      message('pp-msg-fiche', 'succes', fiche.en_ligne ? 'C’est enregistré ✅ Votre fiche est déjà à jour sur « Nos pros ALB ».' : 'C’est enregistré ✅');
    }
    if (enregistrementARefaire) { enregistrementARefaire = false; enregistrer(profilId, true); }
  }

  async function envoyerPapierTexte(bouton, profilId) {
    const type = bouton.dataset.type;
    const valeur = el('pp-papier-' + type).value.trim();
    if (!valeur) { message('pp-msg-papier-' + type, 'erreur', ERREURS.VALEUR_MANQUANTE); return; }
    if (papierDe(type).expire && !(el('pp-date-' + type) || {}).value) { message('pp-msg-papier-' + type, 'erreur', ERREURS.DATE_MANQUANTE); return; }
    bouton.disabled = true;
    const { error } = await albSupabase.rpc('alb_pro_deposer_papier', { p_type: type, p_valeur: valeur, p_chemin: null, p_nom: null });
    const dateOk = error || !papierDe(type).expire ? { error: null } : await enregistrerDate(type);
    bouton.disabled = false;
    if (error) { console.error('[ALB DEBUG] papier :', error); message('pp-msg-papier-' + type, 'erreur', erreurDe(error)); return; }
    if (dateOk.error) { console.error('[ALB DEBUG] date papier :', dateOk.error); await charger(); dessiner(profilId); message('pp-msg-papier-' + type, 'erreur', erreurDe(dateOk.error)); return; }
    await charger();
    dessiner(profilId);
    message('pp-msg-papier-' + type, 'succes', 'Merci, c’est bien reçu ✅ Jocelyne le vérifie.');
  }

  async function envoyerPapierFichier(input, profilId) {
    const fichier = input.files[0];
    const type = input.dataset.type;
    const idMsg = 'pp-msg-papier-' + type;
    if (!fichier) return;
    let dateLue = null;
    // Pas de date indiquée : on essaie de la lire dans le PDF
    if (papierDe(type).expire && !(el('pp-date-' + type) || {}).value) {
      if (fichier.type === 'application/pdf') {
        message(idMsg, 'info', 'Lecture de la date de fin dans votre document…');
        try { dateLue = await dateFinDuPdf(fichier, type); } catch (err) { console.error('[ALB DEBUG] lecture PDF :', err); }
        console.log('[ALB DEBUG] date lue dans le PDF :', dateLue);
      }
      if (!dateLue) {
        input.value = '';
        message(idMsg, 'erreur', fichier.type === 'application/pdf'
          ? 'Nous n’avons pas trouvé la date de fin dans ce document. Indiquez-la ci-dessus (« Valable jusqu’au »), puis choisissez à nouveau le fichier.'
          : ERREURS.DATE_MANQUANTE);
        return;
      }
      el('pp-date-' + type).value = dateLue;
    }
    if (fichier.size > 10 * 1024 * 1024) { message(idMsg, 'erreur', 'Ce fichier est trop lourd : 10 Mo au plus.'); return; }
    if (!/^image\//.test(fichier.type) && fichier.type !== 'application/pdf') { message(idMsg, 'erreur', 'Choisissez un PDF ou une photo.'); return; }
    message(idMsg, 'info', 'Envoi en cours…');
    const extension = fichier.type === 'application/pdf' ? 'pdf' : ((fichier.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg');
    const chemin = profilId + '/' + type + '-' + Date.now() + '.' + extension;
    const envoi = await albSupabase.storage.from('pro-documents').upload(chemin, fichier, { contentType: fichier.type, upsert: false });
    if (envoi.error) { console.error('[ALB DEBUG] papier fichier :', envoi.error); message(idMsg, 'erreur', 'Le fichier n’a pas pu être envoyé. Réessayez.'); return; }
    const { error } = await albSupabase.rpc('alb_pro_deposer_papier', { p_type: type, p_valeur: null, p_chemin: chemin, p_nom: fichier.name });
    if (error) { console.error('[ALB DEBUG] papier :', error); message(idMsg, 'erreur', erreurDe(error)); return; }
    if (papierDe(type).expire) {
      const dateOk = await enregistrerDate(type);
      if (dateOk.error) { console.error('[ALB DEBUG] date papier :', dateOk.error); await charger(); dessiner(profilId); message(idMsg, 'erreur', erreurDe(dateOk.error)); return; }
    }
    await charger();
    dessiner(profilId);
    message(idMsg, 'succes', dateLue
      ? 'Merci, c’est bien reçu ✅ Nous avons lu la date de fin : ' + dateAvecAnnee(dateLue) + '. Si elle n’est pas juste, corrigez-la puis cliquez « Enregistrer la date ». Jocelyne vérifie votre document.'
      : 'Merci, c’est bien reçu ✅ Jocelyne le vérifie.');
  }

  async function enregistrerDateSeule(bouton, profilId) {
    const type = bouton.dataset.type;
    const idMsg = 'pp-msg-papier-' + type;
    bouton.disabled = true;
    const { error } = await enregistrerDate(type);
    bouton.disabled = false;
    if (error) { console.error('[ALB DEBUG] date papier :', error); message(idMsg, 'erreur', erreurDe(error)); return; }
    await charger();
    dessiner(profilId);
    message(idMsg, 'succes', 'Date enregistrée ✅ Vous serez prévenu avant l’expiration.');
  }

  async function agirRenvoi(bouton, profilId) {
    const action = bouton.dataset.action;
    let r;
    if (action === 'demander-renvoi') {
      const id = el('pp-confrere').value;
      if (!id) { message('pp-msg-renvoi', 'erreur', 'Choisissez un confrère.'); return; }
      bouton.disabled = true;
      r = await albSupabase.rpc('alb_renvoi_demander', { p_remplacant: id, p_message: el('pp-mot').value.trim() || null });
    } else if (action === 'annuler-renvoi') {
      if (!window.confirm('Vous arrêtez ce remplacement ?')) return;
      bouton.disabled = true;
      r = await albSupabase.rpc('alb_renvoi_annuler');
    } else {
      if (action === 'refuser-renvoi' && !window.confirm('Vous confirmez ? Votre confrère sera prévenu.')) return;
      bouton.disabled = true;
      r = await albSupabase.rpc('alb_renvoi_repondre', { p_renvoi: bouton.dataset.renvoi, p_decision: action === 'accepter-renvoi' ? 'accepter' : 'refuser' });
    }
    const idMsg = bouton.dataset.renvoi ? 'pp-msg-' + bouton.dataset.renvoi : 'pp-msg-renvoi';
    if (r.error) { bouton.disabled = false; message(idMsg, 'erreur', erreurDe(r.error)); return; }
    await charger();
    dessiner(profilId);
    const textes = {
      'demander-renvoi': 'C’est envoyé ✅ Votre confrère reçoit un e-mail pour accepter.',
      'annuler-renvoi': 'C’est noté.',
      'accepter-renvoi': 'Merci ✅ Votre confrère est prévenu.',
      'refuser-renvoi': 'C’est noté, votre confrère est prévenu.'
    };
    message(action === 'accepter-renvoi' || action === 'refuser-renvoi' ? 'pp-msg-renvoi' : 'pp-msg-renvoi', 'succes', textes[action]);
  }

  async function charger() {
    const [a, b, c] = await Promise.all([albSupabase.rpc('alb_pro_ma_fiche'), albSupabase.rpc('alb_pro_confreres'), albSupabase.rpc('alb_pro_mes_papiers')]);
    if (a.error) throw a.error;
    fiche = a.data;
    confreres = b.data || [];
    papiers = c.data || [];
  }

  function styles() {
    if (el('pp-styles')) return;
    const s = document.createElement('style');
    s.id = 'pp-styles';
    s.textContent = [
      '.pp-bloc{border:1px solid #E8E6E1;border-radius:10px;padding:14px;margin-top:14px;font-size:.92rem;}',
      '.pp-bloc p{margin-top:6px;}',
      '.pp-titre{font-weight:700;color:#5A3A6A;margin-top:0 !important;}',
      '.pp-etat{font-size:.88rem;}',
      '.pp-etat a{color:#5A3A6A;font-weight:600;}',
      '.pp-form{margin-top:10px;}',
      '.pp-photo{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;}',
      '#pp-apercu img,.pp-sans-photo{width:84px;height:84px;border-radius:50%;object-fit:cover;background:#EFEAE3;display:flex;align-items:center;justify-content:center;font-size:2rem;}',
      '.pp-champ{margin-bottom:12px;}',
      '.pp-champ label,.pp-label{display:block;font-weight:600;font-size:.88rem;margin-bottom:6px;}',
      '.pp-champ input:not([type=checkbox]),.pp-champ select,.pp-champ textarea{width:100%;padding:10px;border:1px solid #D8D5CE;border-radius:6px;font-family:inherit;font-size:.95rem;background:#fff;color:#4A4A47;}',
      '.pp-champ textarea{resize:vertical;}',
      '.pp-cases{display:flex;flex-wrap:wrap;gap:8px;}',
      '.pp-cases label{display:flex;align-items:center;gap:6px;font-weight:500;font-size:.88rem;background:#FBF8F3;border:1px solid #E8E6E1;border-radius:6px;padding:7px 10px;margin:0;cursor:pointer;}',
      '.pp-cases input{accent-color:#5A3A6A;width:16px;height:16px;}',
      '.pp-deux{display:grid;grid-template-columns:1fr;gap:0 12px;}',
      '@media (min-width:600px){.pp-deux{grid-template-columns:2fr 1fr;}}',
      '.pp-leger{font-weight:400;color:#7a7a75;}',
      '.pp-aide{font-size:.8rem;color:#7a7a75;margin-top:4px;}',
      '.pp-btn{display:inline-block;border:1px solid #D8D5CE;background:#FBF8F3;color:#4A4A47;border-radius:6px;padding:9px 12px;font-family:inherit;font-size:.9rem;font-weight:600;cursor:pointer;}',
      '.pp-btn:hover{border-color:#5A3A6A;color:#5A3A6A;}',
      '.pp-oui{background:#EEF6EE;border-color:#CBE3CD;color:#2E6B34;}',
      '.pp-lien{background:none;border:none;text-decoration:underline;padding:4px;}',
      '.pp-boutons{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}',
      '.pp-demande{border-top:1px dashed #E8E6E1;padding-top:10px;margin-top:10px;}',
      '.pp-mot{font-style:italic;overflow-wrap:anywhere;}',
      '.pp-bloc .message{margin:10px 0 0;}',
      '.pp-enregistrer{margin-top:8px;}',
      '.pp-papier{border-top:1px dashed #E8E6E1;padding-top:10px;margin-top:10px;}',
      '.pp-papier-titre{font-weight:600;font-size:.88rem;}',
      '.pp-ligne-saisie{display:flex;gap:8px;margin-top:6px;}',
      '.pp-ligne-saisie input{flex:1;min-width:0;padding:10px;border:1px solid #D8D5CE;border-radius:6px;font-family:inherit;font-size:.95rem;}',
      '.pp-papier .pp-btn{margin-top:6px;}',
      '.pp-pastille{display:inline-block;font-size:.76rem;font-weight:700;padding:2px 9px;border-radius:12px;margin-left:4px;}',
      '.pp-attente{background:#FBF3E4;color:#8A6A1F;}',
      '.pp-ok{background:#EEF6EE;color:#2E6B34;}',
      '.pp-non{background:#FBECEC;color:#8A2D2D;}',
      '.pp-validite{align-items:center;flex-wrap:wrap;}',
      '.pp-validite label{font-size:.85rem;font-weight:600;}',
      '.pp-validite input{flex:0 1 180px;}',
      '.pp-alerte{font-style:normal;background:#FBF3E4;border-radius:6px;padding:6px 10px;margin-top:6px;color:#8A6A1F;}',
    ].join('\n');
    document.head.appendChild(s);
  }

  // ---------- Point d'entrée, appelé par espace-alb.html (pros seulement) ----------
  window.albMonProfilPro = async function (profil) {
    const zone = el('profil-pro');
    if (!zone || !profil || !profil.id || profil.role === 'particulier') return;
    styles();
    if (!zone.dataset.branche) {
      zone.dataset.branche = '1';
      zone.addEventListener('click', function (ev) {
        const b = ev.target.closest('[data-action]');
        if (!b || b.disabled) return;
        if (b.dataset.action === 'papier-envoyer') { envoyerPapierTexte(b, profil.id); return; }
        if (b.dataset.action === 'papier-date') { enregistrerDateSeule(b, profil.id); return; }
        agirRenvoi(b, profil.id);
      });
      zone.addEventListener('change', function (ev) {
        if (ev.target.classList.contains('pp-papier-fichier')) envoyerPapierFichier(ev.target, profil.id);
      });
    }
    try { await charger(); } catch (ex) {
      console.error('[ALB DEBUG] ma fiche pro :', ex);
      zone.innerHTML = '<div class="message visible erreur">Votre fiche n’a pas pu être chargée. Rechargez la page dans un instant.</div>';
      return;
    }
    dessiner(profil.id);
    // Lien « Remplir mon espace » de l'e-mail de validation : on descend jusqu'aux papiers
    if (location.hash === '#mes-papiers' && el('pp-papiers')) {
      setTimeout(function () { el('pp-papiers').scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 300);
    }
  };
})();
