// ============================================================
// alb-connexion — guichet de connexion et d'inscription ALB Immobilier
// v15 : Projets ALB (mise en relation avec les pros)
// v17 : travaux avec plusieurs corps de métier, résidence secondaire, envoi par Jocelyne avec son mot
// Le PIN est vérifié ICI, sur le serveur, jamais dans le navigateur.
// Si tout est bon, on renvoie un jeton à usage unique que la page
// échange contre une vraie session Supabase (auth.uid() connu partout).
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const ORIGINES_AUTORISEES = [
  "https://albimmobilier.fr",
  "https://www.albimmobilier.fr",
  "https://reliable-crumble-6e286a.netlify.app",
];

function entetes(req: Request) {
  const origine = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGINES_AUTORISEES.includes(origine) ? origine : ORIGINES_AUTORISEES[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    "Vary": "Origin",
  };
}

function reponse(req: Request, corps: unknown, statut = 200) {
  return new Response(JSON.stringify(corps), { status: statut, headers: entetes(req) });
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const EMAIL_VALIDE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PIN_VALIDE = /^[0-9]{4}$/;

// ============================================================
// Alerte à Jocelyne : chaque nouvelle inscription arrive sur
// contact@albimmobilier.fr avec tout ce qu'il faut pour rappeler.
// Si l'envoi échoue, l'inscription n'est PAS bloquée.
// ============================================================
const BREVO_API_KEY = Deno.env.get("BREVO_API_KEY") || "";
const EMAIL_ALERTE = "contact@albimmobilier.fr";

function echapperHtml(texte: unknown) {
  return String(texte ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// ============================================================
// Étiquettes dans l'objet des e-mails : les filtres Zimbra de
// Jocelyne rangent chaque e-mail (et chaque réponse) dans le bon
// dossier. Les mots doivent correspondre à ses dossiers.
// ============================================================
const CHAMPS_MEMBRE = "id, prenom, nom, email, telephone, role, sous_role_immo, est_acquereur, est_vendeur, est_client_pro, besoin_autre, metier_autre, nom_entreprise";

function etiquettesObjet(p: any) {
  if (!p) return "";
  const e: string[] = [];
  if (p.role === "courtier") e.push("[COURTIERS]");
  if (p.role === "artisan") e.push("[ARTISANS]");
  if (p.role === "immo") e.push(p.sous_role_immo === "mandataire" ? "[MANDATAIRES IMMO]" : "[AGENTS IMMO]");
  if (p.role === "autre") e.push("[AUTRES METIERS]");
  if (p.est_vendeur) e.push("[PARTICULIERS VENDEURS]");
  if (p.est_acquereur) e.push("[PARTICULIERS ACQUEREURS]");
  if (p.est_client_pro) e.push("[Particulier Pro]");
  if (!e.length) e.push("[AUTRES]");
  return e.join(" ") + " ";
}

// Signature officielle de Jocelyne, en bas de chaque e-mail envoyé aux membres
const SIGNATURE_EMAIL = `
      <table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;margin-top:26px;">
        <tr>
          <td style="padding:0 18px 0 0;vertical-align:middle;">
            <a href="https://albimmobilier.fr" style="text-decoration:none;">
              <img src="https://albimmobilier.fr/logo-signature.png" alt="ALB Sud Immobilier" width="140" height="77" style="display:block;border:0;width:140px;height:77px;">
            </a>
          </td>
          <td style="border-left:2px solid #B28E3D;padding:2px 0 2px 18px;vertical-align:middle;">
            <div style="font-size:17px;font-weight:bold;color:#5A3A6A;line-height:22px;">Jocelyne Rimlinger</div>
            <div style="font-size:13px;color:#4A4A47;line-height:20px;">Fondatrice · <strong style="color:#5A3A6A;">ALB Sud Immobilier</strong></div>
            <div style="font-size:13px;line-height:20px;padding-top:6px;">
              <a href="tel:+33745602805" style="color:#4A4A47;text-decoration:none;">📱 07 45 60 28 05</a>
            </div>
            <div style="font-size:13px;line-height:20px;">
              <a href="mailto:contact@albimmobilier.fr" style="color:#4A4A47;text-decoration:none;">✉️ contact@albimmobilier.fr</a>
            </div>
            <div style="font-size:13px;line-height:20px;">
              <a href="https://albimmobilier.fr" style="color:#B28E3D;text-decoration:none;font-weight:bold;">🌐 albimmobilier.fr</a>
            </div>
            <div style="font-size:12px;color:#B28E3D;font-style:italic;line-height:18px;padding-top:6px;">Quand l'ancien se met à la bien · À la bien, toujours ✨</div>
          </td>
        </tr>
      </table>`;

function telephoneLisible(tel: string) {
  const chiffres = tel.replace(/\D/g, "");
  if (chiffres.length === 10) return chiffres.replace(/(\d{2})(?=\d)/g, "$1 ").trim();
  return tel;
}

async function alerterInscription(infos: {
  prenom: string; nom: string; email: string; telephone: string;
  estAcquereur: boolean; estVendeur: boolean; estClientPro: boolean; metierPro: string;
  nomEntreprise: string; siret: string; besoinAutre: string; metierAutre: string; message: string; etiquette: string;
}) {
  if (!BREVO_API_KEY) {
    console.error("[ALB] Alerte inscription non envoyée : clé Brevo absente");
    return;
  }

  const libellesMetier: Record<string, string> = {
    courtier: "Courtier", artisan: "Artisan", agent: "Agent immobilier", mandataire: "Mandataire immobilier",
  };
  const casquettes: string[] = [];
  if (infos.estAcquereur) casquettes.push("🔎 Acheteur");
  if (infos.estVendeur) casquettes.push("🏡 Vendeur");
  if (infos.estClientPro) casquettes.push("🛠️ Client pro");
  if (infos.besoinAutre) casquettes.push("✨ Autre");
  if (infos.metierPro === "autre") casquettes.push("🤝 Autre métier : " + infos.metierAutre);
  else if (infos.metierPro) casquettes.push("🤝 " + libellesMetier[infos.metierPro]);
  const estPro = !!infos.metierPro;

  const dateParis = new Date().toLocaleString("fr-FR", {
    timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long",
    year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const tel = telephoneLisible(infos.telephone);
  const telLien = infos.telephone.replace(/[^0-9+]/g, "");

  const ligne = (titre: string, valeur: string) =>
    `<tr><td style="padding:8px 12px;color:#7a7a75;font-size:14px;white-space:nowrap;vertical-align:top;">${titre}</td>` +
    `<td style="padding:8px 12px;color:#2a2a28;font-size:15px;font-weight:600;">${valeur}</td></tr>`;

  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#F5F3F0;padding:24px;">
    <div style="background:#5A3A6A;color:#ffffff;padding:20px 24px;border-radius:8px 8px 0 0;">
      <div style="font-size:13px;opacity:0.85;">Nouvelle inscription sur albimmobilier.fr</div>
      <div style="font-size:22px;font-weight:bold;margin-top:4px;">${echapperHtml(infos.prenom)} ${echapperHtml(infos.nom)}</div>
      <div style="font-size:14px;margin-top:6px;">${echapperHtml(casquettes.join("  ·  "))}</div>
    </div>
    <div style="background:#ffffff;padding:8px 12px 20px;border-radius:0 0 8px 8px;">
      ${estPro ? `<p style="margin:14px 12px;padding:12px;background:#FBF3E4;border-left:4px solid #B28E3D;color:#5A3A6A;font-size:14px;">📞 <strong>Pro à rappeler</strong> pour faire connaissance avant validation sur « Nos pros ALB ».</p>` : ""}
      ${infos.message ? `<div style="margin:14px 12px;padding:12px 14px;background:#F4EEF6;border-left:4px solid #5A3A6A;border-radius:4px;"><div style="font-size:13px;color:#7a7a75;margin-bottom:4px;">💬 Son message</div><div style="font-size:15px;color:#2a2a28;white-space:pre-line;">${echapperHtml(infos.message)}</div></div>` : ""}
      <table style="width:100%;border-collapse:collapse;margin-top:6px;">
        ${ligne("Téléphone", `<a href="tel:${echapperHtml(telLien)}" style="color:#5A3A6A;">${echapperHtml(tel)}</a>`)}
        ${ligne("E-mail", `<a href="mailto:${echapperHtml(infos.email)}" style="color:#5A3A6A;">${echapperHtml(infos.email)}</a>`)}
        ${ligne("Profil", echapperHtml(casquettes.join(", ")))}
        ${estPro ? ligne("Entreprise", echapperHtml(infos.nomEntreprise || "—")) : ""}
        ${estPro ? ligne("SIRET", echapperHtml(infos.siret || "Pas encore indiqué")) : ""}
        ${ligne("Accepte d'être recontacté", "✅ Oui")}
        ${ligne("Inscrit le", echapperHtml(dateParis))}
      </table>
      <p style="margin:18px 12px 0;font-size:13px;color:#7a7a75;">Répondre à ce message écrit directement à ${echapperHtml(infos.prenom)}.</p>
    </div>
    <p style="text-align:center;font-size:12px;color:#7a7a75;margin-top:14px;">ALB Sud Immobilier · à la bien, toujours ✨</p>
  </div>`;

  const sujet = `${infos.etiquette}🆕 Nouvelle inscription : ${infos.prenom} ${infos.nom} — ${casquettes.map(c => c.replace(/^\S+\s/, "")).join(", ")}`;

  try {
    const resultat = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": BREVO_API_KEY, "Content-Type": "application/json", "accept": "application/json" },
      body: JSON.stringify({
        sender: { name: "ALB Sud Immobilier", email: EMAIL_ALERTE },
        to: [{ email: EMAIL_ALERTE, name: "Jocelyne" }],
        replyTo: { email: infos.email, name: `${infos.prenom} ${infos.nom}` },
        subject: sujet,
        htmlContent: html,
      }),
    });
    if (!resultat.ok) console.error("[ALB] Alerte inscription refusée par Brevo :", resultat.status, await resultat.text());
    else console.log("[ALB] Alerte inscription envoyée pour", infos.email);
  } catch (erreur) {
    console.error("[ALB] Alerte inscription impossible :", erreur);
  }
}

// Fabrique un jeton de connexion à usage unique (aucun e-mail envoyé)
async function creerJetonConnexion(email: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data?.properties?.hashed_token) {
    console.error("[ALB] generateLink:", error);
    throw new Error("JETON_IMPOSSIBLE");
  }
  return data.properties.hashed_token;
}

async function connexion(req: Request, corps: any) {
  const email = String(corps.email || "").trim().toLowerCase();
  const pin = String(corps.pin || "").trim();
  if (!EMAIL_VALIDE.test(email) || !PIN_VALIDE.test(pin)) {
    return reponse(req, { ok: false, code: "IDENTIFIANTS_INCORRECTS" });
  }

  const { data, error } = await admin.rpc("alb_verifier_pin", { p_email: email, p_pin: pin });
  if (error) {
    console.error("[ALB] alb_verifier_pin:", error);
    return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
  }
  const resultat = data?.[0]?.resultat;

  if (resultat === "BLOQUE_ALERTE") {
    await alerterBlocage(data[0].profile_id);
    return reponse(req, { ok: false, code: "BLOQUE_LONG" });
  }
  if (resultat === "BLOQUE") return reponse(req, { ok: false, code: "BLOQUE" });
  // Même message pour « e-mail inconnu » et « mauvais PIN » : on ne dit pas
  // à un inconnu si un e-mail existe chez ALB.
  if (resultat !== "OK") return reponse(req, { ok: false, code: "IDENTIFIANTS_INCORRECTS" });

  const jeton = await creerJetonConnexion(email);
  return reponse(req, { ok: true, jeton });
}

async function inscription(req: Request, corps: any) {
  const email = String(corps.email || "").trim().toLowerCase();
  const pin = String(corps.pin || "").trim();
  const prenom = String(corps.prenom || "").trim();
  const nom = String(corps.nom || "").trim();
  const telephone = String(corps.telephone || "").replace(/[^0-9+]/g, "");
  const estAcquereur = corps.est_acquereur === true;
  const estVendeur = corps.est_vendeur === true;
  const estClientPro = corps.est_client_pro === true;
  const metierPro = String(corps.metier_pro || ""); // "", courtier, artisan, agent, mandataire
  const nomEntreprise = String(corps.nom_entreprise || "").trim();
  const siret = String(corps.siret || "").replace(/\s/g, "");
  const besoinAutre = corps.autre_coche === true ? String(corps.besoin_autre || "").trim().slice(0, 300) : "";
  const metierAutre = metierPro === "autre" ? String(corps.metier_autre || "").trim().slice(0, 100) : "";
  // Petit mot libre laissé à Jocelyne (facultatif, sauf si « Autre » est coché)
  const message = String(corps.message || corps.besoin_autre || "").trim().slice(0, 1000);

  if (!EMAIL_VALIDE.test(email)) return reponse(req, { ok: false, code: "EMAIL_INVALIDE" });
  if (!PIN_VALIDE.test(pin)) return reponse(req, { ok: false, code: "PIN_INVALIDE" });
  if (!prenom || !nom) return reponse(req, { ok: false, code: "NOM_MANQUANT" });
  if (telephone.replace(/\D/g, "").length < 10) return reponse(req, { ok: false, code: "TELEPHONE_INVALIDE" });
  if (corps.cgu_acceptees !== true) return reponse(req, { ok: false, code: "CGU_NON_ACCEPTEES" });
  if (corps.accepte_recontact !== true) return reponse(req, { ok: false, code: "RECONTACT_NON_ACCEPTE" });
  if (corps.autre_coche === true && !besoinAutre) return reponse(req, { ok: false, code: "AUTRE_A_PRECISER" });
  if (metierPro === "autre" && !metierAutre) return reponse(req, { ok: false, code: "METIER_AUTRE_MANQUANT" });

  let role = "particulier";
  let sousRoleImmo: string | null = null;
  if (metierPro === "courtier" || metierPro === "artisan") role = metierPro;
  else if (metierPro === "agent" || metierPro === "mandataire") { role = "immo"; sousRoleImmo = metierPro; }
  else if (metierPro === "autre") role = "autre";
  else if (metierPro !== "") return reponse(req, { ok: false, code: "METIER_INVALIDE" });

  if (!estAcquereur && !estVendeur && !estClientPro && !metierPro && !besoinAutre) {
    return reponse(req, { ok: false, code: "CASQUETTE_MANQUANTE" });
  }
  if (role !== "particulier" && role !== "autre" && !nomEntreprise) return reponse(req, { ok: false, code: "ENTREPRISE_MANQUANTE" });
  if (metierPro && siret && !/^[0-9]{14}$/.test(siret)) return reponse(req, { ok: false, code: "SIRET_INVALIDE" });

  const creerCompte = () => admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: {
      prenom, nom, telephone, role,
      sous_role_immo: sousRoleImmo,
      nom_entreprise: metierPro ? nomEntreprise || null : null,
      siret: metierPro && siret ? siret : null,
      besoin_autre: besoinAutre || null,
      metier_autre: metierAutre || null,
      est_acquereur: estAcquereur,
      est_vendeur: estVendeur,
      est_client_pro: estClientPro,
      cgu_acceptees: true,
      accepte_recontact: true,
      message_inscription: message || null,
    },
  });
  const emailDejaPris = (erreur: any) => {
    const texteErreur = String(erreur?.message || "").toLowerCase();
    return texteErreur.includes("already") || texteErreur.includes("registered") || texteErreur.includes("exists");
  };

  let { data: cree, error: erreurCreation } = await creerCompte();

  // Filet de sécurité : si l'e-mail est pris par un identifiant resté SANS fiche
  // (fiche supprimée à la main), on nettoie cet identifiant et on réessaie une fois.
  if (erreurCreation && emailDejaPris(erreurCreation)) {
    const { data: nettoye } = await admin.rpc("alb_supprimer_identifiant_orphelin", { p_email: email });
    if (nettoye === true) {
      console.log("[ALB] Identifiant orphelin nettoyé pour", email);
      ({ data: cree, error: erreurCreation } = await creerCompte());
    }
  }

  if (erreurCreation || !cree?.user) {
    if (emailDejaPris(erreurCreation)) {
      return reponse(req, { ok: false, code: "EMAIL_DEJA_UTILISE" });
    }
    console.error("[ALB] createUser:", erreurCreation);
    return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
  }

  const { error: erreurPin } = await admin.rpc("alb_definir_pin", { p_profile_id: cree.user.id, p_pin: pin });
  if (erreurPin) {
    console.error("[ALB] alb_definir_pin:", erreurPin);
    // On annule l'inscription pour ne pas laisser un compte sans PIN
    await admin.auth.admin.deleteUser(cree.user.id);
    return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
  }

  const etiquette = etiquettesObjet({ role, sous_role_immo: sousRoleImmo, est_acquereur: estAcquereur, est_vendeur: estVendeur, est_client_pro: estClientPro });

  // Prévenir Jocelyne (sans jamais bloquer l'inscription)
  await alerterInscription({ prenom, nom, email, telephone, estAcquereur, estVendeur, estClientPro, metierPro, nomEntreprise, siret, besoinAutre, metierAutre, message, etiquette });

  // E-mail de bienvenue au nouveau membre (copie dans contact@ pour la trace)
  await envoyerBienvenue({ prenom, nom, email, estPro: !!metierPro, etiquette });
  await noter(cree.user.id, "Inscription + e-mail de bienvenue envoyé");

  const jeton = await creerJetonConnexion(email);
  return reponse(req, { ok: true, jeton });
}

// ============================================================
// Accès au compte : code PIN oublié, nouveau code, changement
// d'adresse e-mail. Chaque étape laisse une trace (historique)
// et prévient Jocelyne sur contact@albimmobilier.fr.
// ============================================================
const ADRESSE_SITE = "https://albimmobilier.fr";

// Gabarit commun des e-mails envoyés aux membres (au nom d'ALB Sud Immobilier)
function gabaritEmail(titre: string, contenu: string) {
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#F5F3F0;padding:24px;">
    <div style="background:#5A3A6A;color:#ffffff;padding:20px 24px;border-radius:8px 8px 0 0;">
      <div style="font-size:13px;opacity:0.85;">ALB Sud Immobilier</div>
      <div style="font-size:21px;font-weight:bold;margin-top:4px;">${titre}</div>
    </div>
    <div style="background:#ffffff;padding:22px 24px;border-radius:0 0 8px 8px;color:#2a2a28;font-size:15px;line-height:1.6;">
      ${contenu}
      ${SIGNATURE_EMAIL}
    </div>
  </div>`;
}

function boutonEmail(lien: string, texte: string) {
  return `<p style="text-align:center;margin:24px 0;"><a href="${lien}" style="background:#B28E3D;color:#ffffff;text-decoration:none;padding:14px 26px;border-radius:6px;font-weight:bold;display:inline-block;">${texte}</a></p>
  <p style="font-size:12px;color:#7a7a75;">Si le bouton ne marche pas, copiez cette adresse dans votre navigateur :<br><span style="word-break:break-all;">${lien}</span></p>`;
}

// Envoi par Brevo, au nom d'« ALB Sud Immobilier » depuis contact@.
// copieJocelyne = une copie arrive aussi dans la boîte contact@ (trace).
async function envoyerEmail(opts: { a: string; nom?: string; sujet: string; html: string; copieJocelyne?: boolean; repondreA?: { email: string; name: string }; etiquette?: string; expediteur?: string }) {
  if (!BREVO_API_KEY) { console.error("[ALB] Envoi impossible : clé Brevo absente"); return false; }
  const corps: Record<string, unknown> = {
    sender: { name: "ALB Sud Immobilier", email: opts.expediteur || EMAIL_ALERTE },
    to: [{ email: opts.a, name: opts.nom || opts.a }],
    subject: (opts.etiquette || "") + opts.sujet,
    htmlContent: opts.html,
  };
  if (opts.copieJocelyne && opts.a.toLowerCase() !== EMAIL_ALERTE) corps.bcc = [{ email: EMAIL_ALERTE, name: "Jocelyne (copie)" }];
  if (opts.repondreA) corps.replyTo = opts.repondreA;
  try {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": BREVO_API_KEY, "Content-Type": "application/json", "accept": "application/json" },
      body: JSON.stringify(corps),
    });
    if (!r.ok) { console.error("[ALB] Brevo a refusé :", r.status, await r.text()); return false; }
    return true;
  } catch (e) { console.error("[ALB] Envoi impossible :", e); return false; }
}

// ---------- E-mail de bienvenue, juste après l'inscription ----------
async function envoyerBienvenue(m: { prenom: string; nom: string; email: string; estPro: boolean; etiquette: string }) {
  const lienEspace = `${ADRESSE_SITE}/espace-alb.html`;
  const contenu = m.estPro ? `
      <p>Bonjour ${echapperHtml(m.prenom)},</p>
      <p>Merci d'avoir rejoint ALB Sud Immobilier !</p>
      <p>Votre inscription est bien arrivée. Avant de mettre un pro en avant, je prends toujours le temps de faire connaissance : je vous appellerai très vite pour un petit échange.</p>
      <p>Une fois votre profil validé, il apparaîtra dans « Nos pros ALB ». Vous pouvez déjà le compléter (photo, présentation, zones) dans votre espace, avec votre e-mail et votre code PIN.</p>
      ${boutonEmail(lienEspace, "Mon espace ALB")}
      <p>Une question ? Répondez simplement à cet e-mail, ou appelez-moi au 07 45 60 28 05.</p>` : `
      <p>Bonjour ${echapperHtml(m.prenom)},</p>
      <p>Merci de votre confiance : vous faites maintenant partie d'ALB Sud Immobilier !</p>
      <p>Votre projet est bien arrivé. Je vais prendre le temps de le lire, puis je vous appellerai pour mieux le comprendre et vous orienter vers les bonnes personnes.</p>
      <p>En attendant, votre espace ALB vous attend. Pour vous connecter, il vous suffit de votre e-mail et de votre code PIN à 4 chiffres.</p>
      ${boutonEmail(lienEspace, "Mon espace ALB")}
      <p>Une question ? Répondez simplement à cet e-mail, ou appelez-moi au 07 45 60 28 05.</p>`;
  await envoyerEmail({
    a: m.email, nom: `${m.prenom} ${m.nom}`.trim(), copieJocelyne: true, etiquette: m.etiquette,
    sujet: `Bienvenue chez ALB Sud Immobilier, ${m.prenom} 💜`,
    html: gabaritEmail(`Bienvenue, ${echapperHtml(m.prenom)} !`, contenu),
  });
}

// Alerte pour Jocelyne, avec les coordonnées pour rappeler
async function alerterJocelyne(sujet: string, intro: string, lignes: [string, string][], repondreA?: { email: string; name: string }, etiquette?: string) {
  const tableau = lignes.filter(([, v]) => v).map(([t, v]) =>
    `<tr><td style="padding:7px 12px;color:#7a7a75;font-size:14px;white-space:nowrap;vertical-align:top;">${t}</td><td style="padding:7px 12px;font-size:15px;font-weight:600;">${v}</td></tr>`).join("");
  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;background:#F5F3F0;padding:24px;">
    <div style="background:#4B1A3E;color:#ffffff;padding:18px 24px;border-radius:8px 8px 0 0;font-size:18px;font-weight:bold;">🔑 ${echapperHtml(sujet)}</div>
    <div style="background:#ffffff;padding:14px 12px 20px;border-radius:0 0 8px 8px;">
      <p style="margin:6px 12px 12px;font-size:15px;color:#2a2a28;">${intro}</p>
      <table style="width:100%;border-collapse:collapse;">${tableau}</table>
      <p style="margin:16px 12px 0;"><a href="${ADRESSE_SITE}/gestion-site.html" style="color:#5A3A6A;font-weight:bold;">Ouvrir Gestion du site →</a></p>
    </div>
  </div>`;
  await envoyerEmail({ a: EMAIL_ALERTE, nom: "Jocelyne", sujet: "🔑 " + sujet, html, repondreA, etiquette });
}

function coordonneesMembre(m: { prenom?: string; nom?: string; telephone?: string; email?: string }): [string, string][] {
  const tel = String(m.telephone || "");
  return [
    ["Membre", echapperHtml(`${m.prenom || ""} ${m.nom || ""}`.trim())],
    ["Téléphone", tel ? `<a href="tel:${echapperHtml(tel.replace(/[^0-9+]/g, ""))}" style="color:#5A3A6A;">${echapperHtml(telephoneLisible(tel))}</a>` : ""],
    ["E-mail", m.email ? `<a href="mailto:${echapperHtml(m.email)}" style="color:#5A3A6A;">${echapperHtml(m.email)}</a>` : ""],
  ];
}

async function trouverProfilParEmail(email: string) {
  const { data } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("email", email.toLowerCase()).limit(1).maybeSingle();
  return data;
}

async function noter(profileId: string | null, evenement: string, detail?: string) {
  const { error } = await admin.rpc("alb_noter", { p_profile_id: profileId, p_evenement: evenement, p_detail: detail || null });
  if (error) console.error("[ALB] alb_noter:", error);
}

// Personne connectée (d'après son jeton de session), ou null
async function membreConnecte(req: Request) {
  const jeton = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jeton || jeton.startsWith("sb_")) return null;
  const { data, error } = await admin.auth.getUser(jeton);
  if (error || !data?.user) return null;
  const { data: profil } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", data.user.id).maybeSingle();
  return profil;
}

// ---------- 1. « J'ai oublié mon code PIN » ----------
async function pinOublie(req: Request, corps: any) {
  const email = String(corps.email || "").trim().toLowerCase();
  // Réponse toujours identique : on ne dit jamais à un inconnu si une adresse existe chez ALB
  const reponseNeutre = reponse(req, { ok: true });
  if (!EMAIL_VALIDE.test(email)) return reponse(req, { ok: false, code: "EMAIL_INVALIDE" });

  const membre = await trouverProfilParEmail(email);
  if (!membre) return reponseNeutre;

  const { data: jeton, error } = await admin.rpc("alb_creer_lien", {
    p_profile_id: membre.id, p_type: "pin_oublie", p_nouvel_email: null, p_minutes: 30, p_cree_par: "site",
  });
  if (error || !jeton) { console.error("[ALB] Lien PIN oublié :", error?.message); return reponseNeutre; }

  const lien = `${ADRESSE_SITE}/nouveau-code.html#jeton=${jeton}`;
  await envoyerEmail({
    a: membre.email, nom: `${membre.prenom || ""} ${membre.nom || ""}`.trim(), copieJocelyne: true,
    etiquette: etiquettesObjet(membre),
    sujet: "Votre nouveau code PIN — ALB Sud Immobilier",
    html: gabaritEmail("Choisissez votre nouveau code PIN", `
      <p>Bonjour ${echapperHtml(membre.prenom || "")},</p>
      <p>Pas de souci, ça arrive à tout le monde ! Cliquez sur le bouton ci-dessous pour choisir votre nouveau code PIN.</p>
      ${boutonEmail(lien, "Je choisis mon nouveau code")}
      <p style="font-size:14px;color:#4A4A47;">Ce lien reste valable <strong>30 minutes</strong> et ne sert qu'une seule fois.</p>
      <p style="font-size:14px;color:#4A4A47;">Vous n'avez rien demandé ? Ignorez simplement ce message : votre code actuel reste valable. Et si vous avez un doute, appelez-moi, je suis là.</p>`),
  });
  await noter(membre.id, "Lien « code PIN oublié » envoyé", membre.email);
  return reponseNeutre;
}

// ---------- 2. Lire un lien (la page affiche à qui il appartient) ----------
async function lireLien(req: Request, corps: any) {
  const { data } = await admin.rpc("alb_lire_lien", { p_jeton: String(corps.jeton || ""), p_consommer: false });
  const lien = data?.[0];
  if (!lien) return reponse(req, { ok: false, code: "LIEN_INVALIDE" });
  return reponse(req, { ok: true, type: lien.type, prenom: lien.prenom, nouvel_email: lien.nouvel_email });
}

// ---------- 3. Utiliser un lien : nouveau code PIN (+ nouvelle adresse) ----------
async function utiliserLien(req: Request, corps: any) {
  const pin = String(corps.pin || "").trim();
  if (!PIN_VALIDE.test(pin)) return reponse(req, { ok: false, code: "PIN_INVALIDE" });
  const jeton = String(corps.jeton || "");

  // On vérifie d'abord sans consommer, pour ne pas griller le lien en cas de souci
  const { data: avant } = await admin.rpc("alb_lire_lien", { p_jeton: jeton, p_consommer: false });
  const lien = avant?.[0];
  if (!lien) return reponse(req, { ok: false, code: "LIEN_INVALIDE" });

  const ancienEmail = String(lien.email || "").toLowerCase();
  let emailFinal = ancienEmail;

  if (lien.type === "changement_email" && lien.nouvel_email && lien.nouvel_email !== ancienEmail) {
    const dejaPris = await trouverProfilParEmail(lien.nouvel_email);
    if (dejaPris && dejaPris.id !== lien.profile_id) return reponse(req, { ok: false, code: "EMAIL_DEJA_UTILISE" });
    const { error: e1 } = await admin.auth.admin.updateUserById(lien.profile_id, { email: lien.nouvel_email, email_confirm: true });
    if (e1) { console.error("[ALB] Changement e-mail (identifiant) :", e1); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }
    const { error: e2 } = await admin.from("profiles").update({ email: lien.nouvel_email }).eq("id", lien.profile_id);
    if (e2) { console.error("[ALB] Changement e-mail (fiche) :", e2); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }
    emailFinal = lien.nouvel_email;
  }

  const { error: ePin } = await admin.rpc("alb_definir_pin", { p_profile_id: lien.profile_id, p_pin: pin });
  if (ePin) { console.error("[ALB] Nouveau PIN :", ePin); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }

  // Le lien ne pourra plus jamais resservir
  await admin.rpc("alb_lire_lien", { p_jeton: jeton, p_consommer: true });

  const nomComplet = `${lien.prenom || ""} ${lien.nom || ""}`.trim();
  const emailChange = emailFinal !== ancienEmail;
  const { data: profilLien } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", lien.profile_id).maybeSingle();
  const etiquette = etiquettesObjet(profilLien);

  if (emailChange) {
    await noter(lien.profile_id, "Adresse e-mail changée + nouveau code PIN", `${ancienEmail} → ${emailFinal}`);
    await envoyerEmail({
      a: emailFinal, nom: nomComplet, copieJocelyne: true, etiquette,
      sujet: "Votre nouvelle adresse est bien enregistrée",
      html: gabaritEmail("C'est tout bon !", `
        <p>Bonjour ${echapperHtml(lien.prenom || "")},</p>
        <p>Votre nouvelle adresse e-mail et votre nouveau code PIN sont bien enregistrés. Désormais, vous vous connectez avec <strong>${echapperHtml(emailFinal)}</strong>.</p>
        <p>Merci de votre confiance. 💜</p>`),
    });
    if (ancienEmail) {
      await envoyerEmail({
        a: ancienEmail, nom: nomComplet, etiquette,
        sujet: "Votre adresse e-mail a été changée — ALB Sud Immobilier",
        html: gabaritEmail("Votre adresse a été changée", `
          <p>Bonjour ${echapperHtml(lien.prenom || "")},</p>
          <p>Pour information, l'adresse e-mail de votre espace ALB a été remplacée par une nouvelle adresse. Ce message est le dernier que vous recevrez ici.</p>
          <p><strong>Ce n'était pas vous ?</strong> Appelez-moi tout de suite au 07 45 60 28 05 ou répondez à ce message.</p>`),
        repondreA: { email: EMAIL_ALERTE, name: "Jocelyne — ALB Sud Immobilier" },
      });
    }
    await alerterJocelyne(`${nomComplet} a changé d'adresse e-mail`,
      "C'est fait : le lien que tu as préparé a bien servi. Nouvelle adresse et nouveau code PIN enregistrés.",
      [...coordonneesMembre({ ...lien, email: emailFinal }), ["Ancienne adresse", echapperHtml(ancienEmail)]], undefined, etiquette);
  } else {
    await noter(lien.profile_id, "Nouveau code PIN choisi (lien)");
    await envoyerEmail({
      a: emailFinal, nom: nomComplet, etiquette,
      sujet: "Votre code PIN a bien été changé",
      html: gabaritEmail("Votre nouveau code PIN est enregistré", `
        <p>Bonjour ${echapperHtml(lien.prenom || "")},</p>
        <p>Votre nouveau code PIN est bien enregistré. Vous pouvez vous connecter à votre espace ALB dès maintenant.</p>
        <p style="font-size:14px;color:#4A4A47;"><strong>Ce n'était pas vous ?</strong> Appelez-moi au 07 45 60 28 05.</p>`),
    });
    await alerterJocelyne(`${nomComplet} a choisi un nouveau code PIN`,
      "Pour info : ce membre a utilisé son lien « code PIN oublié ». Rien à faire, sauf si ça te semble bizarre.",
      coordonneesMembre({ ...lien, email: emailFinal }), undefined, etiquette);
  }

  // On le connecte directement
  const jetonConnexion = await creerJetonConnexion(emailFinal);
  return reponse(req, { ok: true, jeton: jetonConnexion, email: emailFinal });
}

// ---------- 4. Demande « changer d'adresse / je n'ai plus accès » ----------
async function demandeAcces(req: Request, corps: any) {
  const connecte = await membreConnecte(req);
  const prenom = String(corps.prenom || connecte?.prenom || "").trim().slice(0, 80);
  const nom = String(corps.nom || connecte?.nom || "").trim().slice(0, 80);
  const telephone = String(corps.telephone || connecte?.telephone || "").replace(/[^0-9+]/g, "").slice(0, 20);
  const emailActuel = String(corps.email_actuel || connecte?.email || "").trim().toLowerCase().slice(0, 200);
  const nouvelEmail = String(corps.nouvel_email || "").trim().toLowerCase().slice(0, 200);
  const message = String(corps.message || "").trim().slice(0, 1000);

  if (!prenom || !nom) return reponse(req, { ok: false, code: "NOM_MANQUANT" });
  if (telephone.replace(/\D/g, "").length < 10) return reponse(req, { ok: false, code: "TELEPHONE_INVALIDE" });
  if (nouvelEmail && !EMAIL_VALIDE.test(nouvelEmail)) return reponse(req, { ok: false, code: "EMAIL_INVALIDE" });

  // On retrouve le membre : connecté, sinon par son ancienne adresse, sinon par son téléphone
  let membre = connecte;
  if (!membre && EMAIL_VALIDE.test(emailActuel)) membre = await trouverProfilParEmail(emailActuel);
  if (!membre && telephone) {
    const fin = telephone.replace(/\D/g, "").slice(-9);
    const { data } = await admin.from("profiles").select(CHAMPS_MEMBRE).ilike("telephone", `%${fin}`).limit(1).maybeSingle();
    membre = data;
  }

  // Anti-abus : 3 demandes par heure maximum pour une même adresse / un même téléphone
  const depuis = new Date(Date.now() - 3600_000).toISOString();
  const { count: parTel } = await admin.from("alb_demandes_acces").select("id", { count: "exact", head: true })
    .gte("cree_le", depuis).eq("telephone", telephone);
  const { count: parEmail } = emailActuel
    ? await admin.from("alb_demandes_acces").select("id", { count: "exact", head: true }).gte("cree_le", depuis).eq("email_actuel", emailActuel)
    : { count: 0 };
  if ((parTel || 0) >= 3 || (parEmail || 0) >= 3) return reponse(req, { ok: true });

  const { error } = await admin.from("alb_demandes_acces").insert({
    profile_id: membre?.id || null, prenom, nom, telephone,
    email_actuel: emailActuel || null, nouvel_email: nouvelEmail || null, message: message || null,
  });
  if (error) { console.error("[ALB] Demande d'accès :", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }
  if (membre) await noter(membre.id, "Demande de changement d'adresse / d'accès", nouvelEmail ? `Nouvelle adresse souhaitée : ${nouvelEmail}` : undefined);

  await alerterJocelyne(`${prenom} ${nom} demande à changer son accès`,
    membre
      ? "Rappelle-le pour vérifier que c'est bien lui, puis ouvre sa fiche dans Gestion du site → « 🔑 Accès »."
      : "⚠️ Je n'ai pas retrouvé de membre avec cette adresse ou ce téléphone. Rappelle-le pour comprendre.",
    [
      ["Demandeur", echapperHtml(`${prenom} ${nom}`)],
      ["Téléphone", `<a href="tel:${echapperHtml(telephone)}" style="color:#5A3A6A;">${echapperHtml(telephoneLisible(telephone))}</a>`],
      ["Adresse actuelle", echapperHtml(emailActuel)],
      ["Nouvelle adresse", echapperHtml(nouvelEmail)],
      ["Son message", echapperHtml(message)],
      ["Membre retrouvé", membre ? echapperHtml(`${membre.prenom || ""} ${membre.nom || ""} (${membre.email})`) : "Non"],
    ],
    EMAIL_VALIDE.test(emailActuel) ? { email: emailActuel, name: `${prenom} ${nom}` } : undefined,
    membre ? etiquettesObjet(membre) : "[AUTRES] ");

  return reponse(req, { ok: true });
}

// ---------- 5. Changer son code PIN depuis son espace (connecté) ----------
async function changerPin(req: Request, corps: any) {
  const membre = await membreConnecte(req);
  if (!membre) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);
  const pin = String(corps.pin || "").trim();
  if (!PIN_VALIDE.test(pin)) return reponse(req, { ok: false, code: "PIN_INVALIDE" });

  const { error } = await admin.rpc("alb_definir_pin", { p_profile_id: membre.id, p_pin: pin });
  if (error) { console.error("[ALB] Changement PIN :", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }
  await noter(membre.id, "Code PIN changé depuis son espace");

  await envoyerEmail({
    a: membre.email, nom: `${membre.prenom || ""} ${membre.nom || ""}`.trim(), etiquette: etiquettesObjet(membre),
    sujet: "Votre code PIN a bien été changé",
    html: gabaritEmail("Votre nouveau code PIN est enregistré", `
      <p>Bonjour ${echapperHtml(membre.prenom || "")},</p>
      <p>Vous venez de changer votre code PIN depuis votre espace ALB. C'est bien enregistré.</p>
      <p style="font-size:14px;color:#4A4A47;"><strong>Ce n'était pas vous ?</strong> Appelez-moi tout de suite au 07 45 60 28 05.</p>`),
  });
  await alerterJocelyne(`${membre.prenom || ""} ${membre.nom || ""} a changé son code PIN`,
    "Pour info : changement fait depuis son espace ALB. Rien à faire.", coordonneesMembre(membre), undefined, etiquettesObjet(membre));
  return reponse(req, { ok: true });
}

// ---------- Alerte quand un compte est bloqué 24 h ----------
async function alerterBlocage(profileId: string) {
  const { data: m } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", profileId).maybeSingle();
  if (!m) return;
  await alerterJocelyne(`Compte bloqué 24 h : ${m.prenom || ""} ${m.nom || ""}`,
    "10 codes PIN faux d'affilée : le compte est bloqué 24 heures. Soit la personne a vraiment oublié son code (appelle-la), soit quelqu'un essaie d'entrer à sa place. Tu peux la débloquer dans Gestion du site.",
    coordonneesMembre(m), undefined, etiquettesObjet(m));
}

// ---------- 6. Jocelyne met un nouveau code PIN (membre au téléphone) ----------
async function adminDefinirPin(req: Request, corps: any) {
  const moi = await membreConnecte(req);
  if (!moi) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);
  const { data: estAdmin } = await admin.from("alb_admins").select("profile_id").eq("profile_id", moi.id).maybeSingle();
  if (!estAdmin) return reponse(req, { ok: false, code: "ACCES_REFUSE" }, 403);

  const pin = String(corps.pin || "").trim();
  if (!PIN_VALIDE.test(pin)) return reponse(req, { ok: false, code: "PIN_INVALIDE" });
  const { data: membre } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", String(corps.profile_id || "")).maybeSingle();
  if (!membre) return reponse(req, { ok: false, code: "PROFIL_INTROUVABLE" });

  // Nouveau code + compte débloqué
  const { error } = await admin.rpc("alb_definir_pin", { p_profile_id: membre.id, p_pin: pin });
  if (error) { console.error("[ALB] PIN par Jocelyne :", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }
  // Les liens encore valables ne servent plus à rien : on les annule
  await admin.from("alb_liens_acces").update({ utilise_le: new Date().toISOString() }).eq("profile_id", membre.id).is("utilise_le", null);
  await noter(membre.id, "Code PIN changé par Jocelyne (au téléphone)");

  await envoyerEmail({
    a: membre.email, nom: `${membre.prenom || ""} ${membre.nom || ""}`.trim(), copieJocelyne: true, etiquette: etiquettesObjet(membre),
    sujet: "Votre code PIN a bien été changé",
    html: gabaritEmail("Votre nouveau code PIN est enregistré", `
      <p>Bonjour ${echapperHtml(membre.prenom || "")},</p>
      <p>Comme convenu au téléphone, j'ai enregistré votre nouveau code PIN. Vous pouvez vous connecter à votre espace ALB dès maintenant avec votre adresse <strong>${echapperHtml(membre.email)}</strong> et ce nouveau code.</p>
      <p>Si vous le souhaitez, vous pouvez le changer à tout moment depuis votre espace, rubrique « Mon profil ».</p>
      <p style="font-size:14px;color:#4A4A47;"><strong>Vous ne m'avez pas appelée ?</strong> Prévenez-moi tout de suite au 07 45 60 28 05.</p>`),
  });
  return reponse(req, { ok: true });
}


// ============================================================
// ANNONCES : dépôt d'une annonce + vendeurs sous mandat exclusif
// ============================================================
const LETTRE_DPE = /^[A-G]$/;
const CP_VALIDE = /^[0-9]{5}$/;
const VIDEO_YOUTUBE = /^https:\/\/(www\.)?(youtube\.com|youtu\.be)\/\S+$/i;

function texte(v: unknown, max: number) { return String(v ?? "").trim().slice(0, max); }
function nombre(v: unknown) { const n = Number(String(v ?? "").replace(/\s/g, "").replace(",", ".")); return isFinite(n) ? n : NaN; }

// ---------- 7. Dépôt d'une annonce (la personne est connectée) ----------
async function deposerAnnonce(req: Request, corps: any) {
  const membre: any = await membreConnecte(req);
  if (!membre) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);

  const estPro = membre.role === "immo";
  const typeBien = texte(corps.type_bien, 20);
  const prix = nombre(corps.prix);
  const surface = nombre(corps.surface_m2);
  const pieces = corps.nb_pieces ? nombre(corps.nb_pieces) : null;
  const terrain = corps.surface_terrain_m2 ? nombre(corps.surface_terrain_m2) : null;
  const ville = texte(corps.ville, 80);
  const cp = texte(corps.code_postal, 5);
  const dpe = texte(corps.dpe, 1).toUpperCase();
  const ges = texte(corps.ges, 1).toUpperCase();
  const description = texte(corps.description, 4000);
  const depMin = corps.depenses_energie_min ? Math.round(nombre(corps.depenses_energie_min)) : null;
  const depMax = corps.depenses_energie_max ? Math.round(nombre(corps.depenses_energie_max)) : null;
  const videos = (Array.isArray(corps.videos) ? corps.videos : []).map((v: unknown) => texte(v, 300)).filter(Boolean);
  const adresse = texte(corps.adresse, 300);
  const message = texte(corps.message, 1000);
  const honoraires = texte(corps.honoraires_texte, 300);
  const agence = texte(corps.agence_nom, 120) || membre.nom_entreprise || "";

  if (!["maison", "appartement"].includes(typeBien)) return reponse(req, { ok: false, code: "TYPE_BIEN_INVALIDE" });
  if (!(prix >= 1000 && prix <= 50_000_000)) return reponse(req, { ok: false, code: "PRIX_INVALIDE" });
  if (!(surface >= 5 && surface <= 5000)) return reponse(req, { ok: false, code: "SURFACE_INVALIDE" });
  if (pieces !== null && !(pieces >= 1 && pieces <= 50)) return reponse(req, { ok: false, code: "PIECES_INVALIDES" });
  if (terrain !== null && !(terrain >= 0 && terrain <= 1_000_000)) return reponse(req, { ok: false, code: "TERRAIN_INVALIDE" });
  if (!ville || !CP_VALIDE.test(cp)) return reponse(req, { ok: false, code: "VILLE_INVALIDE" });
  if (!LETTRE_DPE.test(dpe) || !LETTRE_DPE.test(ges)) return reponse(req, { ok: false, code: "DPE_INVALIDE" });
  if (description.length < 30) return reponse(req, { ok: false, code: "DESCRIPTION_COURTE" });
  if (videos.length > 2 || videos.some((v: string) => !VIDEO_YOUTUBE.test(v))) return reponse(req, { ok: false, code: "VIDEO_INVALIDE" });
  if (estPro) {
    if (corps.certifie_mandat_detenu !== true) return reponse(req, { ok: false, code: "MANDAT_NON_CERTIFIE" });
    if (!honoraires) return reponse(req, { ok: false, code: "HONORAIRES_MANQUANTS" });
  } else if (corps.certifie_sans_exclusif !== true) {
    return reponse(req, { ok: false, code: "EXCLUSIF_NON_CERTIFIE" });
  }

  // Anti-abus : 5 annonces en attente maximum par membre
  const { count } = await admin.from("annonces").select("id", { count: "exact", head: true })
    .eq("vendeur_id", membre.id).eq("statut", "en_attente");
  if ((count || 0) >= 5) return reponse(req, { ok: false, code: "TROP_D_ANNONCES" });

  const libelleType = typeBien === "maison" ? "Maison" : "Appartement";
  const titre = texte(corps.titre, 120) || `${libelleType} ${Math.round(surface)} m² — ${ville}`;

  const { data: annonce, error } = await admin.from("annonces").insert({
    vendeur_id: membre.id, titre, description, prix, ville, code_postal: cp,
    type_bien: typeBien, surface_m2: surface, nb_pieces: pieces, surface_terrain_m2: terrain,
    dpe, ges, depenses_energie_min: depMin, depenses_energie_max: depMax,
    type_vente: estPro ? "accompagnee" : "particulier",
    mandat_exclusif_refuse: !estPro,
    agence_nom: estPro ? agence || null : null,
    honoraires_texte: estPro ? honoraires : null,
  }).select("id").single();
  if (error || !annonce) { console.error("[ALB] Dépôt annonce :", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }

  const { error: ePrive } = await admin.from("annonces_prive").insert({
    annonce_id: annonce.id, adresse: adresse || null, telephone: membre.telephone || null, videos,
    message_jocelyne: message || null,
    certifie_sans_exclusif: estPro ? null : true,
    certifie_mandat_detenu: estPro ? true : null,
  });
  if (ePrive) console.error("[ALB] Dépôt annonce (partie privée) :", ePrive);

  if (!estPro && !membre.est_vendeur) await admin.from("profiles").update({ est_vendeur: true }).eq("id", membre.id);
  await noter(membre.id, "Annonce déposée", titre);
  return reponse(req, { ok: true, annonce_id: annonce.id });
}

// ---------- 8. Vendeur sous mandat exclusif : « recontactez-moi à la fin » ----------
async function rappelMandat(req: Request, corps: any) {
  const connecte: any = await membreConnecte(req);
  const prenom = texte(corps.prenom || connecte?.prenom, 80);
  const nom = texte(corps.nom || connecte?.nom, 80);
  const telephone = String(corps.telephone || connecte?.telephone || "").replace(/[^0-9+]/g, "").slice(0, 20);
  const email = texte(corps.email || connecte?.email, 200).toLowerCase();
  const message = texte(corps.message, 1000);
  const fin = texte(corps.fin_mandat, 10);

  if (corps.accepte_recontact !== true) return reponse(req, { ok: false, code: "RECONTACT_NON_ACCEPTE" });
  if (!prenom || !nom) return reponse(req, { ok: false, code: "NOM_MANQUANT" });
  if (telephone.replace(/\D/g, "").length < 10) return reponse(req, { ok: false, code: "TELEPHONE_INVALIDE" });
  if (email && !EMAIL_VALIDE.test(email)) return reponse(req, { ok: false, code: "EMAIL_INVALIDE" });
  let finMandat: string | null = null;
  if (fin) {
    const d = new Date(fin + "T08:00:00+02:00");
    if (isNaN(d.getTime()) || d.getTime() < Date.now() - 86400_000 || d.getTime() > Date.now() + 3 * 365 * 86400_000) {
      return reponse(req, { ok: false, code: "DATE_INVALIDE" });
    }
    finMandat = fin;
  }

  // Anti-abus : 3 demandes par heure pour un même téléphone
  const depuis = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await admin.from("alb_rappels_mandat").select("id", { count: "exact", head: true })
    .gte("cree_le", depuis).eq("telephone", telephone);
  if ((count || 0) >= 3) return reponse(req, { ok: true });

  const { error } = await admin.from("alb_rappels_mandat").insert({
    profile_id: connecte?.id || null, prenom, nom, telephone, email: email || null,
    fin_mandat: finMandat, message: message || null, accepte_recontact: true,
  });
  if (error) { console.error("[ALB] Rappel mandat :", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }

  const dateLisible = finMandat ? new Date(finMandat + "T12:00:00").toLocaleDateString("fr-FR") : "";
  if (finMandat) {
    await admin.from("alb_alertes").insert({
      type: "fin_mandat", profile_id: connecte?.id || null,
      envoyer_apres: new Date(finMandat + "T08:00:00+02:00").toISOString(),
      donnees: { prenom, nom, telephone, email, fin_mandat: finMandat, message },
    });
  }
  await alerterJocelyne(`${prenom} ${nom} vend sous mandat exclusif`,
    finMandat
      ? `Son bien est sous mandat exclusif jusqu'au <strong>${echapperHtml(dateLisible)}</strong>. Je te le rappellerai ce jour-là pour que tu le recontactes.`
      : "Son bien est sous mandat exclusif (date de fin non précisée). Il accepte d'être recontacté.",
    [
      ["Vendeur", echapperHtml(`${prenom} ${nom}`)],
      ["Téléphone", `<a href="tel:${echapperHtml(telephone)}" style="color:#5A3A6A;">${echapperHtml(telephoneLisible(telephone))}</a>`],
      ["E-mail", echapperHtml(email)],
      ["Fin du mandat", echapperHtml(dateLisible)],
      ["Son message", echapperHtml(message)],
    ],
    email ? { email, name: `${prenom} ${nom}` } : undefined,
    "[PARTICULIERS VENDEURS] ");
  if (connecte) await noter(connecte.id, "Vendeur sous mandat exclusif", finMandat ? `fin le ${dateLisible}` : undefined);
  return reponse(req, { ok: true });
}

// Fiche du bien envoyée à l'acheteur : il la garde, même si l'annonce est retirée plus tard
async function ficheBienEmail(annonceId: string) {
  const { data: a } = await admin.from("annonces")
    .select("id, titre, description, prix, ville, code_postal, type_bien, surface_m2, nb_pieces, surface_terrain_m2, dpe, ges, depenses_energie_min, depenses_energie_max, type_vente, agence_nom, honoraires_texte")
    .eq("id", annonceId).maybeSingle();
  if (!a) return "";
  const { data: m } = await admin.from("annonce_medias").select("url").eq("annonce_id", annonceId).order("ordre", { ascending: true }).limit(1);
  const photo = m?.[0]?.url && /^https:\/\//.test(m[0].url) ? m[0].url : "";
  const chiffres = [a.type_bien === "maison" ? "Maison" : "Appartement", a.surface_m2 ? `${a.surface_m2} m²` : "",
    a.nb_pieces ? `${a.nb_pieces} pièces` : "", a.surface_terrain_m2 ? `terrain ${a.surface_terrain_m2} m²` : ""].filter(Boolean).join(" · ");
  const energie = `DPE ${a.dpe || "?"} · GES ${a.ges || "?"}` +
    (a.depenses_energie_min && a.depenses_energie_max ? ` · énergie ${euros(a.depenses_energie_min)} à ${euros(a.depenses_energie_max)} par an` : "");
  const description = String(a.description || "");
  const lien = `${ADRESSE_SITE}/annonce-detail.html?id=${a.id}`;
  return `
    <div style="border:1px solid #E8E6E1;border-radius:8px;overflow:hidden;margin:18px 0;">
      ${photo ? `<a href="${lien}"><img src="${echapperHtml(photo)}" alt="" width="552" style="display:block;width:100%;max-width:552px;height:auto;border:0;"></a>` : ""}
      <div style="padding:14px 16px;">
        <div style="font-size:12px;color:#7a7a75;text-transform:uppercase;letter-spacing:0.5px;">📄 La fiche du bien</div>
        <div style="font-size:17px;font-weight:bold;color:#2a2a28;margin-top:4px;">${echapperHtml(a.titre)}</div>
        <div style="font-size:18px;font-weight:bold;color:#5A3A6A;">${echapperHtml(euros(Number(a.prix)))}</div>
        <div style="font-size:14px;color:#4A4A47;margin-top:4px;">📍 ${echapperHtml(`${a.code_postal} ${a.ville}`)}<br>🏠 ${echapperHtml(chiffres)}<br>⚡ ${echapperHtml(energie)}</div>
        ${a.type_vente === "accompagnee"
          ? `<div style="font-size:14px;margin-top:6px;">🤝 Vente accompagnée${a.agence_nom ? ` par ${echapperHtml(a.agence_nom)}` : ""}${a.honoraires_texte ? ` · Honoraires : ${echapperHtml(a.honoraires_texte)}` : ""}</div>`
          : `<div style="font-size:14px;margin-top:6px;">🏡 Vente entre particuliers</div>`}
        ${description ? `<div style="font-size:14px;color:#4A4A47;margin-top:10px;white-space:pre-line;">${echapperHtml(description.length > 1200 ? description.slice(0, 1200) + "…" : description)}</div>` : ""}
        <p style="margin:12px 0 0;"><a href="${lien}" style="color:#5A3A6A;font-weight:bold;">Voir l'annonce en ligne →</a></p>
      </div>
    </div>`;
}

// ---------- 9. Demande de visite (l'acheteur est connecté) ----------
// Budget : 35 % des revenus moins les crédits en cours, frais de notaire de l'ancien estimés à 7,5 %
function calculerBudget(revenus: number, credits: number, apport: number, duree: number, taux: number) {
  const mensualite = Math.max(0, revenus * 0.35 - credits);
  const t = taux / 100 / 12, n = duree * 12;
  const capital = t > 0 ? mensualite * (1 - Math.pow(1 + t, -n)) / t : mensualite * n;
  return Math.max(0, Math.round((capital + apport) / 1.075 / 1000) * 1000);
}
function aujourdhuiParis() {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function dateLongue(d: string) {
  const x = new Date(d + "T12:00:00");
  return isNaN(x.getTime()) ? d : x.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
}
// Heure de Paris → instant réel (gère l'heure d'été et d'hiver)
function instantParis(jour: string, heure: string) {
  const brut = new Date(`${jour}T${heure}:00Z`);
  const vuAParis = new Date(brut.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
  const vuEnUtc = new Date(brut.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(brut.getTime() - (vuAParis.getTime() - vuEnUtc.getTime()));
}
function euros(n: number) { return Math.round(n).toLocaleString("fr-FR") + " €"; }

async function demanderVisite(req: Request, corps: any) {
  const membre: any = await membreConnecte(req);
  if (!membre) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);
  if (corps.consentement !== true) return reponse(req, { ok: false, code: "CONSENTEMENT_MANQUANT" });

  const { data: a } = await admin.from("annonces")
    .select("id, vendeur_id, titre, prix, ville, code_postal, statut, type_vente, disponibilites_visite, agence_nom, type_bien")
    .eq("id", texte(corps.annonce_id, 40)).maybeSingle();
  if (!a || !["disponible", "sous_offre"].includes(a.statut)) return reponse(req, { ok: false, code: "ANNONCE_INDISPONIBLE" });
  if (a.vendeur_id === membre.id) return reponse(req, { ok: false, code: "VOTRE_ANNONCE" });

  // Le simulateur budget est obligatoire : on refait le calcul ici, on ne croit jamais la page
  const revenus = Math.round(nombre(corps.revenus_mensuels));
  const credits = Math.round(nombre(corps.credits_mensuels || 0));
  const apport = Math.round(nombre(corps.apport || 0));
  const duree = Math.round(nombre(corps.duree_annees));
  const taux = nombre(corps.taux);
  if (!(revenus >= 0 && revenus <= 1_000_000) || !(credits >= 0 && credits <= 1_000_000) || !(apport >= 0 && apport <= 100_000_000)
      || ![15, 20, 25].includes(duree) || !(taux >= 0 && taux <= 20) || (revenus === 0 && apport === 0)) {
    return reponse(req, { ok: false, code: "BUDGET_INVALIDE" });
  }
  const budget = calculerBudget(revenus, credits, apport, duree, taux);
  const prixBien = Math.round(Number(a.prix));
  const dansBudget = budget >= prixBien;

  // Le créneau (vente entre particuliers) ou l'accord pour être appelé (vente accompagnée)
  let jour: string | null = null, heure: string | null = null;
  if (a.type_vente === "particulier") {
    jour = texte(corps.creneau_date, 10) || null;
    heure = texte(corps.creneau_heure, 5) || null;
    if (jour || heure) {
      const dispos = Array.isArray(a.disponibilites_visite) ? a.disponibilites_visite : [];
      const ok = !!jour && !!heure && /^\d{4}-\d{2}-\d{2}$/.test(jour) && /^\d{2}:\d{2}$/.test(heure) && jour >= aujourdhuiParis()
        && dispos.some((d: any) => d && d.date === jour && heure! >= d.debut && heure! < d.fin);
      if (!ok) return reponse(req, { ok: false, code: "CRENEAU_INVALIDE" });
      const { count: pris } = await admin.from("alb_demandes_visite").select("id", { count: "exact", head: true })
        .eq("annonce_id", a.id).eq("creneau_date", jour).eq("creneau_heure", heure).in("statut", ["en_attente", "acceptee"]);
      if ((pris || 0) > 0) return reponse(req, { ok: false, code: "CRENEAU_PRIS" });
    }
  } else if (corps.appel_pro_accepte !== true) {
    return reponse(req, { ok: false, code: "APPEL_NON_ACCEPTE" });
  }

  // Une seule demande en cours par bien, et 10 demandes par jour au plus
  const { count: deja } = await admin.from("alb_demandes_visite").select("id", { count: "exact", head: true })
    .eq("annonce_id", a.id).eq("acheteur_id", membre.id).in("statut", ["en_attente", "acceptee", "autre_moment"]);
  if ((deja || 0) > 0) return reponse(req, { ok: false, code: "DEMANDE_DEJA_FAITE" });
  const { count: duJour } = await admin.from("alb_demandes_visite").select("id", { count: "exact", head: true })
    .eq("acheteur_id", membre.id).gte("cree_le", new Date(Date.now() - 86400_000).toISOString());
  if ((duJour || 0) >= 10) return reponse(req, { ok: false, code: "TROP_DE_DEMANDES" });

  const message = texte(corps.message, 600);
  const partage = corps.partage_budget === true;
  const courtier = corps.courtier_souhaite === true;
  const { data: demande, error } = await admin.from("alb_demandes_visite").insert({
    annonce_id: a.id, acheteur_id: membre.id, type_vente: a.type_vente,
    creneau_date: jour, creneau_heure: heure, appel_pro_accepte: a.type_vente === "accompagnee",
    revenus_mensuels: revenus, credits_mensuels: credits, apport, duree_annees: duree, taux,
    budget_estime: budget, prix_bien: prixBien, dans_budget: dansBudget,
    partage_budget: partage, courtier_souhaite: courtier, message: message || null, consentement: true,
  }).select("id").single();
  if (error || !demande) { console.error("[ALB] Demande de visite :", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }

  if (!membre.est_acquereur) await admin.from("profiles").update({ est_acquereur: true }).eq("id", membre.id);
  const acheteur = { ...membre, est_acquereur: true };
  const { data: vendeur } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", a.vendeur_id).maybeSingle();

  const creneauTexte = jour && heure ? `${dateLongue(jour)} à ${heure.replace(":", "h")}` : "";
  const ligneBudget = partage
    ? (dansBudget ? "✅ Son budget a été vérifié avec le simulateur ALB : ce bien entre dans son budget." : "Son budget a été estimé avec le simulateur ALB.")
    : "";
  const blocMessage = message ? `<div style="margin:12px 0;padding:12px 14px;background:#F4EEF6;border-left:4px solid #5A3A6A;border-radius:4px;white-space:pre-line;">${echapperHtml(message)}</div>` : "";

  const ficheVendeur = await ficheBienEmail(a.id);
  if (vendeur?.email) {
    if (a.type_vente === "accompagnee") {
      // L'agent ou le mandataire rappelle l'acheteur, qui a donné son accord
      const tel = String(acheteur.telephone || "");
      await envoyerEmail({
        a: vendeur.email, nom: `${vendeur.prenom || ""} ${vendeur.nom || ""}`.trim(), etiquette: etiquettesObjet(vendeur),
        repondreA: acheteur.email ? { email: acheteur.email, name: `${acheteur.prenom || ""} ${acheteur.nom || ""}`.trim() } : undefined,
        sujet: `Demande de visite : ${a.titre} — merci de rappeler ${acheteur.prenom || ""} ${acheteur.nom || ""}`.trim(),
        html: gabaritEmail("📅 Nouvelle demande de visite", `
          <p>Bonjour ${echapperHtml(vendeur.prenom || "")},</p>
          <p>Une demande de visite vient d'arriver pour votre bien « <strong>${echapperHtml(a.titre)}</strong> » (${echapperHtml(a.ville)}).</p>
          <p><strong>Merci de rappeler ${echapperHtml(`${acheteur.prenom || ""} ${acheteur.nom || ""}`.trim())}</strong> pour fixer la date de la visite. Il a accepté que vous l'appeliez pour cela.</p>
          <table style="width:100%;border-collapse:collapse;margin:8px 0;">
            <tr><td style="padding:6px 10px;color:#7a7a75;">Acheteur</td><td style="padding:6px 10px;font-weight:600;">${echapperHtml(`${acheteur.prenom || ""} ${acheteur.nom || ""}`.trim())}</td></tr>
            <tr><td style="padding:6px 10px;color:#7a7a75;">Téléphone</td><td style="padding:6px 10px;font-weight:600;">${tel ? `<a href="tel:${echapperHtml(tel.replace(/[^0-9+]/g, ""))}" style="color:#5A3A6A;">${echapperHtml(telephoneLisible(tel))}</a>` : ""}</td></tr>
            <tr><td style="padding:6px 10px;color:#7a7a75;">E-mail</td><td style="padding:6px 10px;font-weight:600;">${echapperHtml(acheteur.email || "")}</td></tr>
          </table>
          ${ligneBudget ? `<p>${ligneBudget}</p>` : ""}${blocMessage}
          <p>Une fois la date convenue avec lui, indiquez-la dans votre espace (« J'ai fixé la visite ») : il reçoit la confirmation, et vous recevez tous les deux un rappel la veille.</p>
          ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html`, "Mon espace ALB")}
          <p>Bonne visite ! 🏡</p>
          ${ficheVendeur}`),
      });
    } else {
      // Vendeur particulier : il ne voit que le prénom et le créneau, et répond depuis son espace
      await envoyerEmail({
        a: vendeur.email, nom: `${vendeur.prenom || ""} ${vendeur.nom || ""}`.trim(), etiquette: etiquettesObjet(vendeur),
        sujet: `Nouvelle demande de visite : ${a.titre}`,
        html: gabaritEmail("📅 Quelqu'un veut visiter votre bien !", `
          <p>Bonjour ${echapperHtml(vendeur.prenom || "")},</p>
          <p><strong>${echapperHtml(acheteur.prenom || "Un acheteur")}</strong> aimerait visiter votre bien « <strong>${echapperHtml(a.titre)}</strong> ».</p>
          ${creneauTexte ? `<p style="font-size:17px;">📅 <strong>${echapperHtml(creneauTexte)}</strong></p>` : "<p>Aucun de vos créneaux ne lui convenait : proposez-lui un moment qui vous arrange.</p>"}
          ${ligneBudget ? `<p>${ligneBudget}</p>` : ""}${blocMessage}
          <p>Répondez-lui depuis votre espace : accepter, proposer un autre moment ou refuser. Dès que vous acceptez, vous recevez tous les deux les coordonnées pour la visite.</p>
          ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html`, "Répondre à la demande")}
          <p>Une question ? Appelez-moi au 07 45 60 28 05.</p>
          ${ficheVendeur}`),
      });
    }
  }

  // Confirmation pour l'acheteur
  if (acheteur.email) {
    const suite = a.type_vente === "accompagnee"
      ? `<p>Le professionnel qui vend ce bien${a.agence_nom ? ` (${echapperHtml(a.agence_nom)})` : ""} a reçu votre demande et va vous appeler pour fixer la date de la visite.</p>`
      : creneauTexte
        ? `<p>Vous avez demandé le <strong>${echapperHtml(creneauTexte)}</strong>. Le propriétaire va vous répondre : dès qu'il accepte, vous recevez l'adresse et ses coordonnées.</p>`
        : `<p>Le propriétaire va vous proposer un moment pour la visite. Vous serez prévenu(e) par e-mail.</p>`;
    await envoyerEmail({
      a: acheteur.email, nom: `${acheteur.prenom || ""} ${acheteur.nom || ""}`.trim(), etiquette: etiquettesObjet(acheteur),
      sujet: `Votre demande de visite : ${a.titre}`,
      html: gabaritEmail("Votre demande de visite est bien partie ✅", `
        <p>Bonjour ${echapperHtml(acheteur.prenom || "")},</p>
        <p>Votre demande pour « <strong>${echapperHtml(a.titre)}</strong> » (${echapperHtml(euros(prixBien))}, ${echapperHtml(a.ville)}) est bien envoyée.</p>
        ${suite}
        <p>Votre budget estimé avec le simulateur ALB : <strong>${echapperHtml(euros(budget))}</strong> (frais de notaire compris, estimation indicative).</p>
        ${courtier ? "<p>Vous avez demandé qu'un courtier partenaire vous rappelle : votre simulation est transmise aux courtiers de votre secteur. Celui qui accepte reçoit votre nom et votre téléphone pour vous appeler, et vous recevez ses coordonnées par e-mail. C'est sans engagement.</p>" : ""}
        ${await ficheBienEmail(a.id)}
        <p>Vous retrouvez vos demandes dans votre espace ALB. Une question ? Répondez simplement à cet e-mail.</p>`),
    });
  }

  // Rappel courtier : même circuit que « Projets ALB » (demande de financement envoyée aux courtiers du secteur,
  // le premier qui accepte lui écrit dans sa messagerie). Jocelyne est prévenue par creerProjet.
  if (courtier) {
    const prep = preparerProjet("financement", {
      objet: "achat_rp", type_bien: ["maison", "appartement"].includes(a.type_bien) ? a.type_bien : "", prix_vise: prixBien,
      revenus_mensuels: revenus, credits_mensuels: credits, apport, duree_annees: duree, taux,
      description: `Demande faite en même temps qu'une demande de visite (bien à ${a.ville}, ${euros(prixBien)}).`,
    });
    if (prep.ok) {
      const cp = CP_VALIDE.test(String(a.code_postal || "")) ? String(a.code_postal) : "";
      await creerProjet(acheteur, { module: "financement", mode: "ouvert", quota: 1, pros: [], codePostal: cp, zone: "",
        details: prep.details, prive: prep.prive, description: prep.description, verifier: false, source: "visite", demandeVisiteId: demande.id, appel: true });
    }
  }

  await noter(membre.id, "Demande de visite", `${a.titre}${creneauTexte ? " · " + creneauTexte : ""}`);
  return reponse(req, { ok: true, demande_id: demande.id, budget_estime: budget, dans_budget: dansBudget });
}

// ---------- 10. Réponses sur une demande de visite (vente entre particuliers) ----------
function nomComplet(p: any) { return `${p?.prenom || ""} ${p?.nom || ""}`.trim(); }
function lienTel(tel: string) {
  return tel ? `<a href="tel:${echapperHtml(tel.replace(/[^0-9+]/g, ""))}" style="color:#5A3A6A;font-weight:bold;">${echapperHtml(telephoneLisible(tel))}</a>` : "";
}
function tableauEmail(lignes: [string, string][]) {
  return `<table style="width:100%;border-collapse:collapse;margin:10px 0;">${lignes.filter(([, v]) => v).map(([t, v]) =>
    `<tr><td style="padding:6px 10px;color:#7a7a75;white-space:nowrap;vertical-align:top;">${t}</td><td style="padding:6px 10px;font-weight:600;">${v}</td></tr>`).join("")}</table>`;
}
function momentTexte(jour: string | null, heure: string | null) {
  return jour && heure ? `${dateLongue(jour)} à ${heure.replace(":", "h")}` : "";
}

async function lireDemande(id: string): Promise<any> {
  const { data: d } = await admin.from("alb_demandes_visite").select("*").eq("id", id).maybeSingle();
  if (!d) return null;
  const { data: a } = await admin.from("annonces").select("id, vendeur_id, titre, ville, code_postal, statut, type_vente").eq("id", d.annonce_id).maybeSingle();
  if (!a) return null;
  const { data: prive } = await admin.from("annonces_prive").select("adresse, telephone, videos").eq("annonce_id", a.id).maybeSingle();
  const { data: vendeur } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", a.vendeur_id).maybeSingle();
  const { data: acheteur } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", d.acheteur_id).maybeSingle();
  return { d, a, prive: prive || {}, vendeur: vendeur || {}, acheteur: acheteur || {} };
}

// Visite confirmée : chacun reçoit les coordonnées de l'autre, et un rappel est prévu la veille
async function confirmerVisite(x: any, jour: string, heure: string) {
  const moment = momentTexte(jour, heure);
  const pro = x.a.type_vente === "accompagnee";
  const fiche = await ficheBienEmail(x.a.id);
  const adresse = `${x.prive.adresse || ""}${x.prive.adresse ? ", " : ""}${x.a.code_postal} ${x.a.ville}`;
  const telVendeur = String(x.prive.telephone || x.vendeur.telephone || "");
  const videos = (x.prive.videos || []).map((v: string, i: number) =>
    `<a href="${echapperHtml(v)}" style="color:#5A3A6A;">Vidéo ${i + 1}</a>`).join(" · ");

  if (x.acheteur.email) {
    await envoyerEmail({
      a: x.acheteur.email, nom: nomComplet(x.acheteur), etiquette: etiquettesObjet(x.acheteur),
      sujet: `Visite confirmée : ${x.a.titre} — ${moment}`,
      html: gabaritEmail("Votre visite est confirmée 🎉", `
        <p>Bonjour ${echapperHtml(x.acheteur.prenom || "")},</p>
        <p>Bonne nouvelle : ${echapperHtml(x.vendeur.prenom || (pro ? "le professionnel" : "le propriétaire"))} vous attend pour visiter « <strong>${echapperHtml(x.a.titre)}</strong> ».</p>
        ${tableauEmail([
          ["Quand", `📅 ${echapperHtml(moment)}`],
          ["Adresse", `📍 ${echapperHtml(adresse)}`],
          [pro ? "Professionnel" : "Propriétaire", echapperHtml(nomComplet(x.vendeur) + (pro && x.vendeur.nom_entreprise ? ` (${x.vendeur.nom_entreprise})` : ""))],
          ["Téléphone", lienTel(telVendeur)],
          ["Vidéos", videos],
        ])}
        <p>Un empêchement ? Prévenez ${pro ? "le professionnel" : "le propriétaire"} directement, et annulez depuis votre espace pour libérer le créneau.</p>
        <p>Je vous enverrai un petit rappel la veille. Bonne visite ! 🏡</p>
        ${fiche}`),
    });
  }
  if (x.vendeur.email) {
    await envoyerEmail({
      a: x.vendeur.email, nom: nomComplet(x.vendeur), etiquette: etiquettesObjet(x.vendeur),
      sujet: `Visite confirmée : ${x.a.titre} — ${moment}`,
      html: gabaritEmail("Visite confirmée ✅", `
        <p>Bonjour ${echapperHtml(x.vendeur.prenom || "")},</p>
        <p>La visite de votre bien « <strong>${echapperHtml(x.a.titre)}</strong> » est confirmée.</p>
        ${tableauEmail([
          ["Quand", `📅 ${echapperHtml(moment)}`],
          ["Visiteur", echapperHtml(nomComplet(x.acheteur))],
          ["Téléphone", lienTel(String(x.acheteur.telephone || ""))],
        ])}
        <p>Je vous enverrai un petit rappel la veille. Bonne visite ! 🏡</p>
        ${fiche}`),
    });
  }
  // Rappel la veille à 18 h (ou tout de suite si la visite est demain et qu'il est déjà tard)
  const veille = new Date(instantParis(jour, "18:00").getTime() - 86400_000);
  const quand = veille.getTime() > Date.now() ? veille : new Date(Date.now() + 5 * 60_000);
  if (instantParis(jour, heure).getTime() > Date.now() + 3 * 3600_000) {
    await admin.from("alb_alertes").insert({
      type: "visite_rappel", annonce_id: x.a.id, profile_id: x.d.acheteur_id,
      envoyer_apres: quand.toISOString(), donnees: { demande_id: x.d.id, jour, heure },
    });
  }
}

async function repondreVisite(req: Request, corps: any) {
  const membre: any = await membreConnecte(req);
  if (!membre) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);
  const x = await lireDemande(texte(corps.demande_id, 40));
  if (!x) return reponse(req, { ok: false, code: "DEMANDE_INTROUVABLE" });
  const estVendeur = x.a.vendeur_id === membre.id;
  const estAcheteur = x.d.acheteur_id === membre.id;
  if (!estVendeur && !estAcheteur) return reponse(req, { ok: false, code: "DEMANDE_INTROUVABLE" });
  // Vente accompagnée : le pro fixe la date au téléphone puis l'indique ici ; chacun peut annuler
  if (x.d.type_vente !== "particulier" && !["annuler", "fixer"].includes(corps.decision)) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
  if (x.d.type_vente !== "particulier" && corps.decision === "fixer" && !estVendeur) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });

  const decision = texte(corps.decision, 20);
  const mot = texte(corps.message, 600);
  const statut = x.d.statut;
  const maj = (champs: Record<string, unknown>) =>
    admin.from("alb_demandes_visite").update({ ...champs, modifie_le: new Date().toISOString() }).eq("id", x.d.id).eq("statut", statut);
  const blocMot = mot ? `<div style="margin:12px 0;padding:12px 14px;background:#F4EEF6;border-left:4px solid #5A3A6A;border-radius:4px;white-space:pre-line;">${echapperHtml(mot)}</div>` : "";

  // ----- Le vendeur répond -----
  if (estVendeur && decision === "accepter") {
    if (statut !== "en_attente" || !x.d.creneau_date || !x.d.creneau_heure) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
    if (x.d.creneau_date < aujourdhuiParis()) return reponse(req, { ok: false, code: "CRENEAU_PASSE" });
    const { error } = await maj({ statut: "acceptee", reponse_vendeur: mot || null });
    if (error) return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
    await confirmerVisite(x, x.d.creneau_date, x.d.creneau_heure);
    await noter(membre.id, "Visite acceptée", `${x.a.titre} · ${momentTexte(x.d.creneau_date, x.d.creneau_heure)}`);
    return reponse(req, { ok: true });
  }
  if (estVendeur && decision === "autre_moment") {
    const jour = texte(corps.date, 10), heure = texte(corps.heure, 5);
    if (!["en_attente", "autre_moment"].includes(statut)) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(heure) || jour < aujourdhuiParis()) return reponse(req, { ok: false, code: "CRENEAU_INVALIDE" });
    const { error } = await maj({ statut: "autre_moment", nouveau_creneau_date: jour, nouveau_creneau_heure: heure, reponse_vendeur: mot || null });
    if (error) return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
    if (x.acheteur.email) {
      await envoyerEmail({
        a: x.acheteur.email, nom: nomComplet(x.acheteur), etiquette: etiquettesObjet(x.acheteur),
        sujet: `Visite : ${x.a.titre} — le propriétaire vous propose un autre moment`,
        html: gabaritEmail("Un autre moment vous est proposé 📅", `
          <p>Bonjour ${echapperHtml(x.acheteur.prenom || "")},</p>
          <p>${echapperHtml(x.vendeur.prenom || "Le propriétaire")} vous propose de visiter « <strong>${echapperHtml(x.a.titre)}</strong> » le :</p>
          <p style="font-size:17px;">📅 <strong>${echapperHtml(momentTexte(jour, heure))}</strong></p>${blocMot}
          <p>Ça vous va ? Acceptez ou déclinez depuis votre espace.</p>
          ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html`, "Répondre")}`),
      });
    }
    await noter(membre.id, "Visite : autre moment proposé", `${x.a.titre} · ${momentTexte(jour, heure)}`);
    return reponse(req, { ok: true });
  }
  if (estVendeur && decision === "refuser") {
    if (!["en_attente", "autre_moment"].includes(statut)) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
    const { error } = await maj({ statut: "refusee", reponse_vendeur: mot || null });
    if (error) return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
    if (x.acheteur.email) {
      await envoyerEmail({
        a: x.acheteur.email, nom: nomComplet(x.acheteur), etiquette: etiquettesObjet(x.acheteur),
        sujet: `Votre demande de visite : ${x.a.titre}`,
        html: gabaritEmail("À propos de votre demande de visite", `
          <p>Bonjour ${echapperHtml(x.acheteur.prenom || "")},</p>
          <p>Le propriétaire de « <strong>${echapperHtml(x.a.titre)}</strong> » ne peut pas donner suite à votre demande de visite pour le moment.</p>${blocMot}
          <p>Ne vous découragez pas : d'autres biens vous attendent, et je reste là si vous avez besoin d'aide pour votre projet.</p>
          ${boutonEmail(`${ADRESSE_SITE}/annonces.html`, "Voir les annonces")}`),
      });
    }
    await noter(membre.id, "Visite refusée", x.a.titre);
    return reponse(req, { ok: true });
  }

  // ----- Vente accompagnée : « J'ai fixé la visite le… » -----
  if (estVendeur && decision === "fixer") {
    const jour = texte(corps.date, 10), heure = texte(corps.heure, 5);
    if (x.d.type_vente !== "accompagnee" || !["en_attente", "acceptee"].includes(statut)) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(jour) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(heure) || jour < aujourdhuiParis()) return reponse(req, { ok: false, code: "CRENEAU_INVALIDE" });
    const { error } = await maj({ statut: "acceptee", creneau_date: jour, creneau_heure: heure });
    if (error) return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
    await confirmerVisite(x, jour, heure);
    await noter(membre.id, "Visite fixée par le pro", `${x.a.titre} · ${momentTexte(jour, heure)}`);
    return reponse(req, { ok: true });
  }

  // ----- L'acheteur répond à un autre moment proposé -----
  if (estAcheteur && decision === "accepter") {
    if (statut !== "autre_moment" || !x.d.nouveau_creneau_date || !x.d.nouveau_creneau_heure) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
    if (x.d.nouveau_creneau_date < aujourdhuiParis()) return reponse(req, { ok: false, code: "CRENEAU_PASSE" });
    const { error } = await maj({ statut: "acceptee", creneau_date: x.d.nouveau_creneau_date, creneau_heure: x.d.nouveau_creneau_heure });
    if (error) return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
    await confirmerVisite(x, x.d.nouveau_creneau_date, x.d.nouveau_creneau_heure);
    await noter(membre.id, "Visite acceptée (autre moment)", x.a.titre);
    return reponse(req, { ok: true });
  }

  // ----- Annulation (acheteur ou vendeur) -----
  if (decision === "annuler") {
    if (!["en_attente", "autre_moment", "acceptee"].includes(statut)) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
    const { error } = await maj({ statut: "annulee", reponse_vendeur: estVendeur ? (mot || null) : x.d.reponse_vendeur });
    if (error) return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
    const autre = estVendeur ? x.acheteur : x.vendeur;
    const qui = estVendeur ? (x.vendeur.prenom || "Le propriétaire") : (x.acheteur.prenom || "Le visiteur");
    if (autre.email) {
      await envoyerEmail({
        a: autre.email, nom: nomComplet(autre), etiquette: etiquettesObjet(autre),
        sujet: `Visite annulée : ${x.a.titre}`,
        html: gabaritEmail("Visite annulée", `
          <p>Bonjour ${echapperHtml(autre.prenom || "")},</p>
          <p>${echapperHtml(qui)} a annulé ${statut === "acceptee" ? `la visite prévue le <strong>${echapperHtml(momentTexte(x.d.creneau_date, x.d.creneau_heure))}</strong>` : "la demande de visite"} pour « <strong>${echapperHtml(x.a.titre)}</strong> ».</p>${blocMot}
          <p>Une question ? Appelez-moi au 07 45 60 28 05.</p>`),
      });
    }
    await noter(membre.id, "Visite annulée", x.a.titre);
    return reponse(req, { ok: true });
  }

  return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
}

// ============================================================
// 11. Projets ALB : mise en relation avec les pros
// Financement → courtiers · Travaux → artisans ·
// Accompagnement vente/achat → agents et mandataires.
// Les pros voient un récapitulatif SANS les coordonnées du
// particulier ; les premiers qui acceptent (dans la limite qu'il a
// choisie) lui écrivent dans sa messagerie ALB.
// ============================================================
const ZONES_PAR_DEPARTEMENT: Record<string, string[]> = {
  "83": ["Toulon et environs", "Centre Var", "Est Var/Golfe", "Dracénie", "Haut Var/Verdon"],
  "13": ["Marseille et environs", "Pays d'Aix", "Aubagne/La Ciotat", "Étang de Berre/Martigues", "Salon/Pays d'Arles"],
};
const UUID_VALIDE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MODULES: Record<string, { titre: string; pros: string; unPro: string; etiquette: string }> = {
  financement: { titre: "Financement", pros: "courtiers", unPro: "courtier", etiquette: "[COURTIERS] " },
  travaux: { titre: "Travaux", pros: "artisans", unPro: "artisan", etiquette: "[ARTISANS] " },
  accompagnement: { titre: "Accompagnement vente / achat", pros: "agents et mandataires", unPro: "agent ou mandataire", etiquette: "[AGENTS IMMO] [MANDATAIRES IMMO] " },
};

// Libellés affichés (mêmes clés que la page projet-demande.html)
const LIBELLES: Record<string, Record<string, string>> = {
  objet: { achat_rp: "Achat de sa résidence principale", achat_rs: "Achat d'une résidence secondaire", investissement: "Investissement locatif", travaux: "Financer des travaux", rachat: "Renégocier ou regrouper des crédits", autre: "Autre projet" },
  type_bien: { maison: "Maison", appartement: "Appartement", terrain: "Terrain", immeuble: "Immeuble", local: "Local professionnel", autre: "Autre" },
  situation: { cdi: "Salarié(e) en CDI", fonctionnaire: "Fonctionnaire", cdd: "CDD / intérim", independant: "Indépendant(e) / chef d'entreprise", retraite: "Retraité(e)", autre: "Autre" },
  delai_fin: { moins_3_mois: "Dans les 3 mois", "3_6_mois": "Dans 3 à 6 mois", plus_6_mois: "Dans plus de 6 mois", ne_sait_pas: "Pas encore défini" },
  categorie: {
    macon: "Maçonnerie", renovation: "Rénovation générale", plombier: "Plomberie", electricien: "Électricité",
    peintre: "Peinture", menuisier: "Menuiserie", couvreur: "Toiture – couverture", carreleur: "Carrelage",
    chauffagiste: "Chauffage", climaticien: "Climatisation", pisciniste: "Piscine", paysagiste: "Jardin – paysage",
    terrassier: "Terrassement – assainissement", facadier: "Façade – isolation", autre: "Autre", ne_sait_pas: "Pas encore défini",
    // anciens codes (demandes déjà envoyées)
    electricite: "Électricité", plomberie: "Plomberie", carrelage: "Carrelage", peinture: "Peinture", menuiserie: "Menuiserie", renovation_globale: "Rénovation globale",
  },
  logement: { maison: "Maison", appartement: "Appartement", autre: "Autre" },
  budget_travaux: { moins_5000: "Moins de 5 000 €", "5000_15000": "5 000 à 15 000 €", "15000_50000": "15 000 à 50 000 €", plus_50000: "Plus de 50 000 €", ne_sait_pas: "Pas encore défini" },
  delai_travaux: { urgent: "Urgent (moins de 2 semaines)", court: "1 à 2 mois", moyen: "2 à 3 mois", long: "Plus de 3 mois" },
  projet: { vendre: "Vendre", acheter: "Acheter", les_deux: "Vendre et acheter" },
  avancement_vente: { prochainement: "Veut vendre prochainement", reflechit: "Réfléchit à vendre", valeur: "Veut connaître la valeur de son bien", ne_sait_pas: "Ne sait pas par où commencer" },
  mandat: { non: "Aucun mandat en cours", simple: "Mandat simple en cours", ne_sait_pas: "Ne sait pas (à vérifier)" },
  avancement_achat: { activement: "Recherche activement", commence: "Commence ses recherches", savoir: "Veut savoir ce qu'il peut acheter", ne_sait_pas: "Ne sait pas par où commencer" },
  priorite: { vendre_dabord: "Vendre d'abord", acheter_dabord: "Acheter d'abord", parallele: "Les deux en parallèle", ne_sait_pas: "Pas encore défini" },
};
function choix(v: unknown, liste: string, obligatoire = false): string | null {
  const t = String(v ?? "");
  if (t === "" && !obligatoire) return "";
  return Object.prototype.hasOwnProperty.call(LIBELLES[liste], t) ? t : null;
}
function libelle(liste: string, v: unknown) { return LIBELLES[liste]?.[String(v ?? "")] || ""; }
// Travaux : les corps de métier choisis (plusieurs possibles), anciens projets compris
const CATEGORIES_TRAVAUX = ["macon", "renovation", "plombier", "electricien", "peintre", "menuisier", "couvreur", "carreleur",
  "chauffagiste", "climaticien", "pisciniste", "paysagiste", "terrassier", "facadier", "autre", "ne_sait_pas",
  // anciens codes, encore acceptés
  "electricite", "plomberie", "carrelage", "peinture", "menuiserie", "renovation_globale"];
function categoriesDe(d: Record<string, any>): string[] {
  return Array.isArray(d?.categories) ? d.categories : (d?.categorie ? [String(d.categorie)] : []);
}
function libelleCategories(d: Record<string, any>) { return categoriesDe(d).map((c) => libelle("categorie", c)).filter(Boolean).join(", "); }
// « Je ne sais pas » (ou seulement « Autre ») : la demande va d'abord chez Jocelyne
function travauxPourJocelyne(module: string, d: Record<string, any>) {
  const c = categoriesDe(d);
  return module === "travaux" && c.length > 0 && (c.includes("ne_sait_pas") || c.every((x) => x === "autre"));
}

// Vérifie les réponses du formulaire et prépare ce que les pros verront (details) et ce qui reste privé (prive)
function preparerProjet(module: string, c: any): { ok: true; details: any; prive: any; description: string; verifier: boolean } | { ok: false; code: string } {
  const description = texte(c.description, 2000);
  if (module === "financement") {
    const objet = choix(c.objet, "objet", true), typeBien = choix(c.type_bien, "type_bien"), situation = choix(c.situation, "situation"), delai = choix(c.delai, "delai_fin");
    const primo = ["oui", "non", ""].includes(String(c.primo ?? "")) ? String(c.primo ?? "") : null;
    if (objet === null || typeBien === null || situation === null || delai === null || primo === null) return { ok: false, code: "CHAMP_INVALIDE" };
    const revenus = Math.round(nombre(c.revenus_mensuels)), credits = Math.round(nombre(c.credits_mensuels || 0));
    const apport = Math.round(nombre(c.apport || 0)), duree = Math.round(nombre(c.duree_annees)), taux = nombre(c.taux);
    const prixVise = c.prix_vise === "" || c.prix_vise == null ? 0 : Math.round(nombre(c.prix_vise));
    if (!(revenus >= 0 && revenus <= 1_000_000) || !(credits >= 0 && credits <= 1_000_000) || !(apport >= 0 && apport <= 100_000_000)
        || ![15, 20, 25].includes(duree) || !(taux >= 0 && taux <= 20) || (revenus === 0 && apport === 0) || !(prixVise >= 0 && prixVise <= 100_000_000)) {
      return { ok: false, code: "BUDGET_INVALIDE" };
    }
    const mensualite = Math.max(0, Math.round(revenus * 0.35 - credits));
    const budget = calculerBudget(revenus, credits, apport, duree, taux);
    const t = taux / 100 / 12, n = duree * 12;
    const emprunt = Math.round((t > 0 ? mensualite * (1 - Math.pow(1 + t, -n)) / t : mensualite * n) / 1000) * 1000;
    return {
      ok: true, description, verifier: false,
      details: { objet, type_bien: typeBien, prix_vise: prixVise || null, situation, primo, delai,
        budget_max: budget, montant_emprunt: emprunt, mensualite_max: mensualite, apport, duree, taux,
        endettement_actuel: revenus > 0 ? Math.round(credits / revenus * 100) : null },
      prive: { revenus_mensuels: revenus, credits_mensuels: credits },
    };
  }
  if (module === "travaux") {
    // Un ou plusieurs corps de métier (l'ancien champ « categorie » seul reste accepté)
    const demandes = Array.isArray(c.categories) ? c.categories.map(String) : (c.categorie ? [String(c.categorie)] : []);
    const categories = CATEGORIES_TRAVAUX.filter((k) => demandes.includes(k));
    const logement = choix(c.logement, "logement"), budget = choix(c.budget, "budget_travaux"), delai = choix(c.delai, "delai_travaux", true);
    if (!categories.length || categories.length !== new Set(demandes).size || logement === null || budget === null || delai === null) return { ok: false, code: "CHAMP_INVALIDE" };
    const categorie = categories[0];
    if (description.length < 20) return { ok: false, code: "DESCRIPTION_TROP_COURTE" };
    return { ok: true, description, verifier: false, prive: {},
      details: { categorie, categories, logement, budget, delai, besoin_financement: c.besoin_financement === true } };
  }
  if (module === "accompagnement") {
    const projet = choix(c.projet, "projet", true);
    if (projet === null) return { ok: false, code: "CHAMP_INVALIDE" };
    const details: any = { projet };
    let verifier = false;
    if (projet === "vendre" || projet === "les_deux") {
      if (c.mandat === "exclusif") return { ok: false, code: "MANDAT_EXCLUSIF" };
      const mandat = choix(c.mandat, "mandat", true), avancement = choix(c.avancement_vente, "avancement_vente", true), typeBien = choix(c.type_bien_vente, "type_bien", true);
      if (mandat === null || avancement === null || typeBien === null) return { ok: false, code: "CHAMP_INVALIDE" };
      Object.assign(details, { mandat, avancement_vente: avancement, type_bien_vente: typeBien });
      verifier = mandat === "ne_sait_pas"; // Jocelyne vérifie avec lui avant toute mise en relation
    }
    if (projet === "acheter" || projet === "les_deux") {
      const avancement = choix(c.avancement_achat, "avancement_achat", true), typeBien = choix(c.type_bien_achat, "type_bien", true);
      const budget = c.budget_achat === "" || c.budget_achat == null ? 0 : Math.round(nombre(c.budget_achat));
      if (avancement === null || typeBien === null || !(budget >= 0 && budget <= 100_000_000)) return { ok: false, code: "CHAMP_INVALIDE" };
      Object.assign(details, { avancement_achat: avancement, type_bien_achat: typeBien, budget_achat: budget || null });
    }
    if (projet === "les_deux") {
      const priorite = choix(c.priorite, "priorite", true);
      if (priorite === null) return { ok: false, code: "CHAMP_INVALIDE" };
      details.priorite = priorite;
    }
    return { ok: true, description, verifier, details, prive: {} };
  }
  return { ok: false, code: "CHAMP_INVALIDE" };
}

// Le récapitulatif montré aux pros (jamais de nom, de téléphone ni d'e-mail)
function recapProjet(p: any): [string, string][] {
  const d = p.details || {};
  const secteur = [p.zone, p.code_postal].filter(Boolean).join(" · ");
  const l: [string, string][] = [["Secteur", secteur]];
  if (p.module === "financement") {
    l.push(["Projet", libelle("objet", d.objet)], ["Type de bien", libelle("type_bien", d.type_bien)],
      ["Prix visé", d.prix_vise ? euros(d.prix_vise) : ""], ["Budget estimé", d.budget_max != null ? euros(d.budget_max) + " (frais de notaire compris)" : ""],
      ["Montant à emprunter", d.montant_emprunt != null ? euros(d.montant_emprunt) : ""], ["Mensualité possible", d.mensualite_max != null ? euros(d.mensualite_max) + " par mois" : ""],
      ["Apport", d.apport != null ? euros(d.apport) : ""], ["Durée souhaitée", d.duree ? `${d.duree} ans (taux ${String(d.taux).replace(".", ",")} %)` : ""],
      ["Endettement actuel", d.endettement_actuel != null ? `${d.endettement_actuel} %` : ""], ["Situation", libelle("situation", d.situation)],
      ["Primo-accédant", d.primo === "oui" ? "Oui" : d.primo === "non" ? "Non" : ""], ["Échéance", libelle("delai_fin", d.delai)]);
  } else if (p.module === "travaux") {
    l.push(["Corps de métier", libelleCategories(d)], ["Logement", libelle("logement", d.logement)],
      ["Budget estimé", libelle("budget_travaux", d.budget)], ["Délai", libelle("delai_travaux", d.delai)],
      ["Besoin de financement", d.besoin_financement ? "Oui" : ""]);
  } else {
    l.push(["Projet", libelle("projet", d.projet)]);
    if (d.avancement_vente) l.push(["Vente", libelle("avancement_vente", d.avancement_vente)], ["Bien à vendre", libelle("type_bien", d.type_bien_vente)], ["Mandat", libelle("mandat", d.mandat)]);
    if (d.avancement_achat) l.push(["Achat", libelle("avancement_achat", d.avancement_achat)], ["Bien recherché", libelle("type_bien", d.type_bien_achat)], ["Budget envisagé", d.budget_achat ? euros(d.budget_achat) : ""]);
    if (d.priorite) l.push(["Priorité", libelle("priorite", d.priorite)]);
  }
  if (d.mot_alb) l.push(["Le mot de Jocelyne", String(d.mot_alb)]);
  l.push(["Contact", p.appel_autorise ? "📞 Accepte d'être appelé(e) : son nom et son téléphone vous sont donnés dès que vous acceptez" : "💬 Par la messagerie ALB"]);
  return l.filter(([, v]) => v).map(([t, v]) => [t, echapperHtml(v)] as [string, string]);
}
function blocDescription(p: any) {
  return p.description ? `<div style="margin:12px 0;padding:12px 14px;background:#F4EEF6;border-left:4px solid #5A3A6A;border-radius:4px;white-space:pre-line;">${echapperHtml(p.description)}</div>` : "";
}

// Envoie la demande aux pros (choisis ou du secteur) et les prévient par e-mail
async function envoyerAuxPros(projetId: string): Promise<number> {
  const { data: r, error } = await admin.rpc("alb_projet_distribuer", { p_projet: projetId });
  if (error) { console.error("[ALB] alb_projet_distribuer:", error); throw error; }
  const ids: string[] = r?.pros || [];
  if (!ids.length) return 0;
  const { data: p } = await admin.from("alb_projets").select("*").eq("id", projetId).single();
  const { data: pros } = await admin.from("profiles").select(CHAMPS_MEMBRE).in("id", ids);
  const m = MODULES[p.module];
  const lien = `${ADRESSE_SITE}/espace-alb.html?projet=${p.id}#activite-pro`;
  for (const pro of pros || []) {
    if (!pro.email) continue;
    await envoyerEmail({
      a: pro.email, nom: nomComplet(pro), etiquette: etiquettesObjet(pro),
      sujet: `Nouvelle demande ${m.titre.toLowerCase()} · ${p.zone || p.code_postal || "votre secteur"}`,
      html: gabaritEmail(`📥 Une nouvelle demande pour vous`, `
        <p>Bonjour ${echapperHtml(pro.prenom || "")},</p>
        <p>Un particulier cherche ${p.mode === "direct" ? "<strong>vous</strong> en particulier" : `un ${echapperHtml(m.unPro)} dans votre secteur`} pour son projet. Voici son récapitulatif :</p>
        ${tableauEmail(recapProjet(p))}${blocDescription(p)}
        <p>${p.quota > 1 ? `Il souhaite échanger avec <strong>${p.quota} professionnels</strong> au plus : ` : "Il souhaite échanger avec <strong>un seul professionnel</strong> : "}les premiers qui acceptent la demande remportent la mise en relation.</p>
        <p>Ouvrez votre espace pour accepter ou décliner. En acceptant, vous lui écrivez un premier message : il vous répond dans sa messagerie ALB.</p>
        ${boutonEmail(lien, "Voir la demande")}
        <p>Une question ? Appelez-moi au 07 45 60 28 05.</p>`),
    });
  }
  return ids.length;
}

// Chasseurs immobiliers : même circuit (accepter / refuser dans l'Espace ALB), mail dédié
async function envoyerAuxChasseurs(projetId: string, communes: string[]): Promise<number> {
  const { data: r, error } = await admin.rpc("alb_projet_distribuer_chasseurs", { p_projet: projetId, p_communes: communes });
  if (error) { console.error("[ALB] alb_projet_distribuer_chasseurs:", error); return 0; }
  const ids: string[] = r?.pros || [];
  if (!ids.length) return 0;
  const { data: p } = await admin.from("alb_projets").select("*").eq("id", projetId).single();
  const { data: pros } = await admin.from("profiles").select(CHAMPS_MEMBRE).in("id", ids);
  const lien = `${ADRESSE_SITE}/espace-alb.html?projet=${p.id}#activite-pro`;
  for (const pro of pros || []) {
    if (!pro.email) continue;
    await envoyerEmail({
      a: pro.email, nom: nomComplet(pro), expediteur: "chasseur-immobilier@albimmobilier.fr",
      sujet: "CHASSEUR IMMOBILIER – Une demande d'achat correspond à votre secteur",
      html: gabaritEmail("📥 Une demande d'achat correspond à votre secteur", `
        <p>Bonjour ${echapperHtml(pro.prenom || "")},</p>
        <p>Un particulier recherche un bien à acheter dans votre secteur.</p>
        ${tableauEmail(recapProjet(p))}
        <p>Consultez le détail de la demande dans votre Espace ALB.</p>
        ${boutonEmail(lien, "Voir la demande dans mon Espace ALB")}
        <p>Le premier contact se fait par la messagerie ALB. Le particulier ne reçoit les coordonnées que des chasseurs qui ont accepté, dans la limite qu'il a choisie.</p>`),
    });
  }
  return ids.length;
}

async function creerProjet(membre: any, x: { module: string; mode: string; quota: number; pros: string[]; codePostal: string; zone: string;
  details: any; prive: any; description: string; verifier: boolean; source: string; demandeVisiteId?: string; appel: boolean;
  chasseurs?: boolean; communes?: string[] }) {
  const { data: p, error } = await admin.from("alb_projets").insert({
    particulier_id: membre.id, module: x.module, mode: x.mode, quota: x.quota, pros_choisis: x.pros,
    code_postal: x.codePostal || null, departement: x.codePostal ? x.codePostal.slice(0, 2) : null, zone: x.zone || null,
    details: x.details, prive: x.prive, description: x.description || null, consentement: true,
    source: x.source, demande_visite_id: x.demandeVisiteId || null, statut: x.verifier ? "a_verifier" : "nouvelle",
    appel_autorise: x.appel, appel_autorise_le: x.appel ? new Date().toISOString() : null,
  }).select("*").single();
  if (error || !p) { console.error("[ALB] Projet :", error); return null; }
  const nb = x.verifier ? 0 : await envoyerAuxPros(p.id);
  // Achat : si le particulier accepte d'être recontacté, les chasseurs de ses secteurs reçoivent aussi la demande
  if (!x.verifier && x.chasseurs) await envoyerAuxChasseurs(p.id, x.communes || []);
  const m = MODULES[x.module];

  // Jocelyne est toujours prévenue, avec les coordonnées pour rappeler
  const situation = x.verifier ? "⚠️ À vérifier avec lui avant l'envoi (il ne sait pas s'il a signé un mandat exclusif)."
    : nb === 0 && x.mode !== "direct" && travauxPourJocelyne(x.module, x.details) ? "📞 Travaux pas encore définis : appelle-le pour les préciser, puis envoie sa demande depuis Gestion du site (onglet Projets)."
    : nb === 0 ? `⚠️ Aucun ${m.unPro} disponible dans ce secteur : à orienter à la main.`
    : `Envoyée à ${nb} ${nb > 1 ? m.pros : m.unPro} (${x.mode === "direct" ? "choisis par lui" : "du secteur"}), ${x.quota} au plus pourront accepter.`;
  await alerterJocelyne(`Projet ${m.titre.toLowerCase()} : ${nomComplet(membre)}`, echapperHtml(situation),
    [...coordonneesMembre(membre), ...recapProjet(p),
      ["Revenus / crédits", x.prive.revenus_mensuels != null ? echapperHtml(`${euros(x.prive.revenus_mensuels)} par mois · ${euros(x.prive.credits_mensuels || 0)} de crédits par mois`) : ""],
      ["Description", echapperHtml(x.description)], ["Origine", x.source === "visite" ? "Demande de visite" : "Projets ALB"]],
    membre.email ? { email: membre.email, name: nomComplet(membre) } : undefined,
    etiquettesObjet(membre) + m.etiquette);
  return { projet: p, nb };
}

async function demanderProjet(req: Request, corps: any) {
  const membre: any = await membreConnecte(req);
  if (!membre) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);
  if (corps.consentement !== true) return reponse(req, { ok: false, code: "CONSENTEMENT_MANQUANT" });
  const module = String(corps.module || "");
  if (!MODULES[module]) return reponse(req, { ok: false, code: "CHAMP_INVALIDE" });

  const codePostal = texte(corps.code_postal, 5);
  if (!CP_VALIDE.test(codePostal)) return reponse(req, { ok: false, code: "CP_INVALIDE" });
  const zone = texte(corps.zone, 80);
  if (zone && !(ZONES_PAR_DEPARTEMENT[codePostal.slice(0, 2)] || []).includes(zone)) return reponse(req, { ok: false, code: "ZONE_INVALIDE" });

  const mode = corps.mode === "direct" ? "direct" : corps.mode === "ouvert" ? "ouvert" : "";
  if (!mode) return reponse(req, { ok: false, code: "CHAMP_INVALIDE" });
  let pros: string[] = [];
  let quota = Math.round(nombre(corps.quota));
  if (mode === "direct") {
    pros = [...new Set((Array.isArray(corps.pros) ? corps.pros : []).map((v: unknown) => String(v)))] as string[];
    if (!pros.length || pros.length > 3 || !pros.every((v) => UUID_VALIDE.test(v))) return reponse(req, { ok: false, code: "PROS_INVALIDES" });
    if (pros.includes(membre.id)) return reponse(req, { ok: false, code: "PROS_INVALIDES" });
    quota = pros.length;
  } else if (![1, 2, 3].includes(quota)) {
    return reponse(req, { ok: false, code: "CHAMP_INVALIDE" });
  }

  const prep = preparerProjet(module, corps);
  if (!prep.ok) return reponse(req, { ok: false, code: prep.code });
  // Case « j'accepte d'être appelé(e) » : les pros qui acceptent reçoivent alors son nom et son téléphone
  const appel = corps.appel_autorise === true;

  // Travaux ou achat : le particulier peut aussi demander un courtier. Le courtier reçoit le résultat du
  // simulateur de budget (budget, mensualité, apport, durée), et ses coordonnées seulement s'il accepte d'être appelé.
  const achat = module === "accompagnement" && prep.details.projet !== "vendre";
  let prepCourtier: any = null;
  if (corps.courtier === true && (module === "travaux" || achat)) {
    prepCourtier = preparerProjet("financement", {
      objet: module === "travaux" ? "travaux" : "achat_rp",
      type_bien: module === "travaux" ? (["maison", "appartement"].includes(prep.details.logement) ? prep.details.logement : "")
        : (["maison", "appartement", "terrain", "autre"].includes(prep.details.type_bien_achat) ? prep.details.type_bien_achat : ""),
      prix_vise: achat ? (prep.details.budget_achat || "") : "",
      revenus_mensuels: corps.revenus_mensuels, credits_mensuels: corps.credits_mensuels, apport: corps.apport,
      duree_annees: corps.duree_annees, taux: corps.taux,
      description: module === "travaux" ? `Financement de travaux (${libelleCategories(prep.details).toLowerCase()}).` : "Financement d'un achat immobilier.",
    });
    if (!prepCourtier.ok) return reponse(req, { ok: false, code: prepCourtier.code });
  }

  // 5 demandes par jour au plus
  const { count: duJour } = await admin.from("alb_projets").select("id", { count: "exact", head: true })
    .eq("particulier_id", membre.id).gte("cree_le", new Date(Date.now() - 86400_000).toISOString());
  if ((duJour || 0) >= 5) return reponse(req, { ok: false, code: "TROP_DE_DEMANDES" });

  // Sa casquette suit son projet (pour les étiquettes et son espace)
  const maj: Record<string, boolean> = {};
  if (module === "financement" && !membre.est_acquereur) maj.est_acquereur = true;
  if (module === "travaux" && !membre.est_client_pro) maj.est_client_pro = true;
  if (module === "accompagnement") {
    if (prep.details.projet !== "acheter" && !membre.est_vendeur) maj.est_vendeur = true;
    if (prep.details.projet !== "vendre" && !membre.est_acquereur) maj.est_acquereur = true;
  }
  if (Object.keys(maj).length && membre.role === "particulier") {
    await admin.from("profiles").update(maj).eq("id", membre.id);
    Object.assign(membre, maj);
  }

  // Achat : les lieux recherchés (ville ou code postal, avec leurs communes) et l'accord pour les chasseurs
  const estAchat = module === "accompagnement" && prep.details.projet === "acheter";
  const recherche: { cp: string; communes: string[] }[] = Array.isArray(corps.recherche)
    ? corps.recherche.filter((l: any) => l && CP_VALIDE.test(String(l.cp || "")))
        .map((l: any) => ({ cp: String(l.cp), communes: (Array.isArray(l.communes) ? l.communes : []).map((c: unknown) => String(c)).slice(0, 50) }))
    : [];
  if (estAchat && !recherche.length) return reponse(req, { ok: false, code: "CHAMP_INVALIDE" });
  const chasseurs = estAchat && corps.accord_chasseur === true;
  const communesRecherchees = [...new Set(recherche.flatMap((l) => l.communes))];
  const detailsEnvoyes = estAchat ? { ...prep.details, recherche } : prep.details;

  const r = await creerProjet(membre, { module, mode, quota, pros, codePostal, zone, details: detailsEnvoyes, prive: prep.prive,
    description: prep.description, verifier: prep.verifier, source: "projets", appel, chasseurs, communes: communesRecherchees });
  if (!r) return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
  const m = MODULES[module];

  let rc: any = null;
  if (prepCourtier?.ok) {
    rc = await creerProjet(membre, { module: "financement", mode: "ouvert", quota: 1, pros: [], codePostal, zone,
      details: prepCourtier.details, prive: prepCourtier.prive, description: prepCourtier.description, verifier: false, source: "projets", appel });
  }
  const ligneCourtier = !rc ? "" : rc.nb > 0
    ? `<p>💶 Vous avez aussi demandé qu'un courtier vous rappelle : votre simulation de budget est partie vers ${rc.nb} courtier${rc.nb > 1 ? "s" : ""} de votre secteur. Le premier qui accepte ${appel ? "reçoit votre nom et votre téléphone pour vous appeler" : "vous écrit dans votre messagerie ALB"}, et vous recevez ses coordonnées.</p>`
    : "<p>💶 Pour le financement, je vous trouve un courtier et je reviens vers vous.</p>";

  // Confirmation pour le particulier
  if (membre.email) {
    const suite = prep.verifier
      ? "<p>Vous ne savez pas si vous avez signé un mandat exclusif : je vous appelle pour le vérifier avec vous, puis j'envoie votre demande aux professionnels.</p>"
      : r.nb === 0 && mode !== "direct" && travauxPourJocelyne(module, prep.details)
        ? "<p>Vos travaux restent à préciser : je vous appelle pour en parler avec vous, puis j'envoie votre demande aux bons artisans.</p>"
      : r.nb === 0
        ? `<p>Je n'ai pas encore de ${echapperHtml(m.unPro)} disponible dans votre secteur : je m'en occupe personnellement et je reviens vers vous très vite.</p>`
        : `<p>Votre demande est partie vers ${r.nb} ${echapperHtml(r.nb > 1 ? m.pros : m.unPro)}. ${quota > 1 ? `Les ${quota} premiers` : "Le premier"} qui l'accepte${quota > 1 ? "nt" : ""} vous écri${quota > 1 ? "vent" : "t"} dans votre messagerie ALB : vous êtes prévenu(e) par e-mail.</p>
           <p>${appel ? "Vous avez accepté d'être appelé(e) : seuls les professionnels qui acceptent votre demande reçoivent votre nom et votre téléphone. Vous recevez aussi leurs coordonnées." : "Vos coordonnées ne leur sont pas transmises : ils vous écrivent dans votre messagerie ALB, et vous recevez leurs coordonnées."}</p>`;
    await envoyerEmail({
      a: membre.email, nom: nomComplet(membre), etiquette: etiquettesObjet(membre) + m.etiquette,
      sujet: `Votre demande ${m.titre.toLowerCase()} est bien partie`,
      html: gabaritEmail("Votre demande est bien partie ✅", `
        <p>Bonjour ${echapperHtml(membre.prenom || "")},</p>
        ${suite}
        ${tableauEmail(recapProjet(r.projet))}${blocDescription(r.projet)}
        ${ligneCourtier}
        ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html#mes-projets`, "Suivre ma demande")}
        <p>Une question ? Répondez simplement à cet e-mail, ou appelez-moi au 07 45 60 28 05.</p>`),
    });
  }
  await noter(membre.id, `Projet ${m.titre.toLowerCase()}`, `${r.nb} pro(s) · ${mode}`);
  return reponse(req, { ok: true, projet_id: r.projet.id, nb_pros: r.nb, a_verifier: prep.verifier,
    courtier: !!rc, nb_courtiers: rc ? rc.nb : 0 });
}

// Réponse d'un pro : accepter (avec un premier message) ou décliner
async function repondreProjet(req: Request, corps: any) {
  const pro: any = await membreConnecte(req);
  if (!pro) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);
  const ligne = texte(corps.ligne_id, 40);
  const decision = String(corps.decision || "");
  if (!UUID_VALIDE.test(ligne) || !["accepter", "refuser"].includes(decision)) return reponse(req, { ok: false, code: "DECISION_IMPOSSIBLE" });
  const { data: r, error } = await admin.rpc("alb_projet_repondre", { p_pro: pro.id, p_ligne: ligne, p_decision: decision, p_texte: String(corps.message || "") });
  if (error) { console.error("[ALB] alb_projet_repondre:", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }
  if (!r?.ok) return reponse(req, r || { ok: false, code: "ERREUR_SERVEUR" });

  const { data: p } = await admin.from("alb_projets").select("*").eq("id", r.projet_id).single();
  const { data: particulier } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", p.particulier_id).maybeSingle();
  const m = MODULES[p.module];
  const nomPro = pro.nom_entreprise ? `${nomComplet(pro)} (${pro.nom_entreprise})` : nomComplet(pro);

  if (decision === "accepter") {
    const coordPro = tableauEmail([
      ["Professionnel", echapperHtml(nomPro)],
      ["Téléphone", lienTel(String(pro.telephone || ""))],
      ["E-mail", pro.email ? `<a href="mailto:${echapperHtml(pro.email)}" style="color:#5A3A6A;">${echapperHtml(pro.email)}</a>` : ""],
    ]);
    // Le pro reçoit le nom et le téléphone du particulier seulement si celui-ci a coché « j'accepte d'être appelé(e) »
    if (pro.email) {
      await envoyerEmail({
        a: pro.email, nom: nomComplet(pro), etiquette: etiquettesObjet(pro),
        sujet: `Demande ${m.titre.toLowerCase()} acceptée · ${p.appel_autorise ? `appelez ${nomComplet(particulier)}` : "échangez dans la messagerie"}`,
        html: gabaritEmail("✅ Vous avez accepté la demande", p.appel_autorise ? `
          <p>Bonjour ${echapperHtml(pro.prenom || "")},</p>
          <p>Merci ! Le particulier a accepté d'être appelé. Voici ses coordonnées :</p>
          ${tableauEmail([["Particulier", echapperHtml(nomComplet(particulier))], ["Téléphone", lienTel(String(particulier?.telephone || ""))]])}
          <p>Il a aussi reçu vos coordonnées et votre message. Vous pouvez également lui écrire dans la messagerie ALB.</p>
          ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html?projet=${p.id}#activite-pro`, "Voir la demande")}` : `
          <p>Bonjour ${echapperHtml(pro.prenom || "")},</p>
          <p>Merci ! Votre message est arrivé dans sa messagerie ALB. Il n'a pas souhaité être appelé : continuez l'échange dans la messagerie, c'est lui qui choisit de vous donner son numéro.</p>
          ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html?conversation=${r.conversation_id}#messages`, "Ouvrir la conversation")}`),
      });
    }
    if (particulier?.email) {
      const extrait = String(corps.message || "").trim();
      await envoyerEmail({
        a: particulier.email, nom: nomComplet(particulier), etiquette: etiquettesObjet(particulier) + etiquettesObjet(pro).trim() + " ",
        sujet: `${nomPro} a accepté votre demande ${m.titre.toLowerCase()}`,
        html: gabaritEmail("🤝 Un professionnel a accepté votre demande", `
          <p>Bonjour ${echapperHtml(particulier.prenom || "")},</p>
          <p><strong>${echapperHtml(nomPro)}</strong> a accepté votre demande et vous a écrit dans votre messagerie ALB :</p>
          <div style="margin:12px 0;padding:12px 14px;background:#F4EEF6;border-left:4px solid #5A3A6A;border-radius:4px;white-space:pre-line;">${echapperHtml(extrait.length > 600 ? extrait.slice(0, 600) + "…" : extrait)}</div>
          ${coordPro}
          <p>${p.appel_autorise ? "Comme vous l'avez accepté, il a reçu votre nom et votre téléphone : <strong>il va vous appeler</strong>. Vous pouvez aussi lui répondre dans votre messagerie ALB." : "Répondez-lui depuis votre espace : vous choisissez librement ce que vous partagez (téléphone, rendez-vous…)."}</p>
          ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html?conversation=${r.conversation_id}#messages`, "Lui répondre")}
          ${r.complet ? "" : "<p>D'autres professionnels peuvent encore accepter votre demande : vous serez prévenu(e).</p>"}
          <p>Une question ? Appelez-moi au 07 45 60 28 05.</p>`),
      });
    }
    // Les pros encore en attente apprennent que la demande est complète
    const perdants: string[] = r.perdants || [];
    if (perdants.length) {
      const { data: autres } = await admin.from("profiles").select(CHAMPS_MEMBRE).in("id", perdants);
      for (const a of autres || []) {
        if (!a.email) continue;
        await envoyerEmail({
          a: a.email, nom: nomComplet(a), etiquette: etiquettesObjet(a),
          sujet: `Demande ${m.titre.toLowerCase()} déjà prise · ${p.zone || p.code_postal || ""}`.trim(),
          html: gabaritEmail("Cette demande est déjà prise", `
            <p>Bonjour ${echapperHtml(a.prenom || "")},</p>
            <p>La demande ${echapperHtml(m.titre.toLowerCase())} du secteur ${echapperHtml(p.zone || p.code_postal || "")} a trouvé ${p.quota > 1 ? "ses professionnels" : "son professionnel"} : d'autres pros ont accepté avant vous.</p>
            <p>Merci pour votre réactivité : la prochaine sera peut-être pour vous ! 💪</p>`),
        });
      }
    }
    await noter(pro.id, "Projet accepté", `${m.titre} · rang ${r.rang}`);
    return reponse(req, { ok: true, conversation_id: r.conversation_id, complet: r.complet });
  }

  // Refus : si plus personne ne peut répondre, Jocelyne reprend la main
  if (r.sans_suite) {
    await alerterJocelyne(`Projet ${m.titre.toLowerCase()} sans suite : ${nomComplet(particulier)}`,
      `Tous les ${echapperHtml(m.pros)} contactés ont décliné. À reprendre avec lui.`,
      [...coordonneesMembre(particulier || {}), ...recapProjet(p)],
      particulier?.email ? { email: particulier.email, name: nomComplet(particulier) } : undefined,
      etiquettesObjet(particulier) + m.etiquette);
    if (particulier?.email) {
      await envoyerEmail({
        a: particulier.email, nom: nomComplet(particulier), etiquette: etiquettesObjet(particulier) + m.etiquette,
        sujet: `Votre demande ${m.titre.toLowerCase()} : je prends le relais`,
        html: gabaritEmail("Je prends le relais", `
          <p>Bonjour ${echapperHtml(particulier.prenom || "")},</p>
          <p>Les professionnels contactés ne sont pas disponibles pour votre demande en ce moment. Pas d'inquiétude : je m'en occupe personnellement et je reviens vers vous très vite.</p>
          <p>Une question ? Appelez-moi au 07 45 60 28 05.</p>`),
      });
    }
  }
  await noter(pro.id, "Projet décliné", m.titre);
  return reponse(req, { ok: true });
}

// Jocelyne envoie une demande restée en attente (mandat vérifié, ou nouveaux pros dans le secteur)
async function envoyerProjetAdmin(req: Request, corps: any) {
  const moi: any = await membreConnecte(req);
  if (!moi) return reponse(req, { ok: false, code: "NON_CONNECTE" }, 401);
  const { data: estAdmin } = await admin.from("alb_admins").select("profile_id").eq("profile_id", moi.id).maybeSingle();
  if (!estAdmin) return reponse(req, { ok: false, code: "ACCES_REFUSE" }, 403);
  const id = texte(corps.projet_id, 40);
  if (!UUID_VALIDE.test(id)) return reponse(req, { ok: false, code: "INTROUVABLE" });
  const { data: p } = await admin.from("alb_projets").select("id, statut, module, particulier_id, details, mode, pros_choisis, quota").eq("id", id).maybeSingle();
  if (!p) return reponse(req, { ok: false, code: "INTROUVABLE" });
  if (!["a_verifier", "a_orienter"].includes(p.statut)) return reponse(req, { ok: false, code: "DEJA_ENVOYEE" });
  // Après son appel, Jocelyne peut préciser les corps de métier, choisir elle-même les pros et ajouter un mot pour eux
  const details = { ...(p.details || {}) };
  const maj: Record<string, unknown> = {};
  const mot = texte(corps.mot, 1000);
  if (mot) details.mot_alb = mot;
  if (p.module === "travaux" && Array.isArray(corps.categories)) {
    const categories = CATEGORIES_TRAVAUX.filter((k) => corps.categories.map(String).includes(k));
    if (categories.length) { details.categories = categories; details.categorie = categories[0]; }
  }
  if (Array.isArray(corps.pros) && corps.pros.length) {
    const pros = corps.pros.map(String).filter((x: string) => UUID_VALIDE.test(x)).slice(0, 3);
    if (!pros.length) return reponse(req, { ok: false, code: "PROS_INVALIDES" });
    Object.assign(maj, { mode: "direct", pros_choisis: pros });
  }
  if (mot || Object.keys(maj).length || JSON.stringify(details) !== JSON.stringify(p.details || {})) {
    const { error } = await admin.from("alb_projets").update({ ...maj, details }).eq("id", p.id);
    if (error) { console.error("[ALB] Projet (Jocelyne) :", error); return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500); }
  }
  const nb = await envoyerAuxPros(p.id);
  if (nb > 0) {
    const { data: particulier } = await admin.from("profiles").select(CHAMPS_MEMBRE).eq("id", p.particulier_id).maybeSingle();
    const m = MODULES[p.module];
    if (particulier?.email) {
      await envoyerEmail({
        a: particulier.email, nom: nomComplet(particulier), etiquette: etiquettesObjet(particulier) + m.etiquette,
        sujet: `Votre demande ${m.titre.toLowerCase()} est partie`,
        html: gabaritEmail("Votre demande est partie ✅", `
          <p>Bonjour ${echapperHtml(particulier.prenom || "")},</p>
          <p>Comme convenu, votre demande vient de partir vers ${nb} ${echapperHtml(nb > 1 ? m.pros : m.unPro)}. Dès qu'un professionnel l'accepte, il vous écrit dans votre messagerie ALB et vous êtes prévenu(e) par e-mail.</p>
          ${boutonEmail(`${ADRESSE_SITE}/espace-alb.html#mes-projets`, "Suivre ma demande")}
          <p>Une question ? Appelez-moi au 07 45 60 28 05.</p>`),
      });
    }
  }
  await noter(moi.id, "Projet envoyé par Jocelyne", `${nb} pro(s)`);
  return reponse(req, { ok: true, nb_pros: nb });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: entetes(req) });
  if (req.method !== "POST") return reponse(req, { ok: false, code: "METHODE_INTERDITE" }, 405);

  try {
    const corps = await req.json();
    switch (corps.action) {
      case "connexion": return await connexion(req, corps);
      case "inscription": return await inscription(req, corps);
      case "pin_oublie": return await pinOublie(req, corps);
      case "lire_lien": return await lireLien(req, corps);
      case "utiliser_lien": return await utiliserLien(req, corps);
      case "demande_acces": return await demandeAcces(req, corps);
      case "changer_pin": return await changerPin(req, corps);
      case "admin_definir_pin": return await adminDefinirPin(req, corps);
      case "depot_annonce": return await deposerAnnonce(req, corps);
      case "rappel_mandat": return await rappelMandat(req, corps);
      case "demande_visite": return await demanderVisite(req, corps);
      case "reponse_visite": return await repondreVisite(req, corps);
      case "demande_projet": return await demanderProjet(req, corps);
      case "reponse_projet": return await repondreProjet(req, corps);
      case "envoyer_projet": return await envoyerProjetAdmin(req, corps);
      default: return reponse(req, { ok: false, code: "ACTION_INCONNUE" }, 400);
    }
  } catch (err) {
    console.error("[ALB] alb-connexion:", err);
    return reponse(req, { ok: false, code: "ERREUR_SERVEUR" }, 500);
  }
});
