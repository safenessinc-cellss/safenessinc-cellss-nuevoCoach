import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import type { Auth } from 'firebase-admin/auth';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { google } from 'googleapis';

type StaffRequest = Request & { authUid?: string; authEmail?: string };
type GmailRouteOptions = {
  db: Firestore;
  auth: Auth;
  clientId: () => string;
  clientSecret: () => string;
  encryptionKey: () => string;
  redirectUri: () => string;
};

const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const MAX_PDF_BYTES = 12 * 1024 * 1024;

function encrypt(value: string, secret: string): string {
  const key = Buffer.from(secret, 'base64');
  if (key.length !== 32) throw new Error('GMAIL_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64')).join('.');
}

function decrypt(value: string, secret: string): string {
  const key = Buffer.from(secret, 'base64');
  if (key.length !== 32) throw new Error('Invalid Gmail token encryption key.');
  const [ivText, tagText, ciphertextText] = value.split('.');
  if (!ivText || !tagText || !ciphertextText) throw new Error('Stored Gmail token is malformed.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

function oauthClient(options: GmailRouteOptions) {
  return new google.auth.OAuth2(options.clientId(), options.clientSecret(), options.redirectUri());
}

function safeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function base64Url(value: Buffer): string {
  return value.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function makeMimeMessage(to: string, subject: string, body: string, filename: string, pdf: Buffer): string {
  const boundary = 'coachiso_' + randomBytes(18).toString('hex');
  const encodedSubject = '=?UTF-8?B?' + Buffer.from(subject, 'utf8').toString('base64') + '?=';
  const safeFilename = filename.replace(/[^\w.\- ()]/g, '_').slice(0, 100) || 'curriculum.pdf';
  const bodyBase64 = Buffer.from(body, 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
  const pdfBase64 = pdf.toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
  return [
    'To: ' + to,
    'Subject: ' + encodedSubject,
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    bodyBase64,
    '--' + boundary,
    'Content-Type: application/pdf; name="' + safeFilename + '"',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="' + safeFilename + '"',
    '',
    pdfBase64,
    '--' + boundary + '--',
    '',
  ].join('\r\n');
}

export function registerGmailRoutes(app: Express, options: GmailRouteOptions, requireStaff: (req: StaffRequest, res: Response, next: NextFunction) => void) {
  const { db } = options;
  const requireGmailOwner = (req: StaffRequest, res: Response, next: NextFunction) => {
    if (req.authEmail !== 'safeness.c.a@gmail.com') {
      res.status(403).json({ error: 'Solo el superadministrador puede conectar o utilizar el Gmail de envíos.' });
      return;
    }
    next();
  };

  app.post('/api/gmail/connect', requireStaff, requireGmailOwner, async (req: StaffRequest, res: Response) => {
    try {
      const state = randomBytes(32).toString('base64url');
      await db.collection('gmail_oauth_states').doc(state).set({
        uid: req.authUid,
        email: req.authEmail,
        createdAt: FieldValue.serverTimestamp(),
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      const client = oauthClient(options);
      const url = client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: ['openid', 'email', GMAIL_SCOPE],
        state,
      });
      res.json({ authorizationUrl: url });
    } catch (error) {
      console.error('Gmail OAuth start failed', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'No se pudo iniciar la conexión de Gmail. Revisa la configuración OAuth del servidor.' });
    }
  });

  app.get('/api/gmail/callback', async (req: Request, res: Response) => {
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!state || !code) {
      res.redirect('/admin?gmail=error');
      return;
    }
    try {
      const stateRef = db.collection('gmail_oauth_states').doc(state);
      const stateSnap = await stateRef.get();
      if (!stateSnap.exists) {
        res.redirect('/admin?gmail=invalid_state');
        return;
      }
      const stateData = stateSnap.data()!;
      await stateRef.delete();
      if (typeof stateData.uid !== 'string' || Number(stateData.expiresAt) < Date.now()) {
        res.redirect('/admin?gmail=expired_state');
        return;
      }
      const client = oauthClient(options);
      const { tokens } = await client.getToken(code);
      if (!tokens.refresh_token) {
        res.redirect('/admin?gmail=missing_refresh_token');
        return;
      }
      client.setCredentials(tokens);
      const gmail = google.gmail({ version: 'v1', auth: client });
      const profile = await gmail.users.getProfile({ userId: 'me' });
      const email = (profile.data.emailAddress || '').toLowerCase();
      if (!email) throw new Error('Google did not return the Gmail account address.');
      await db.collection('gmail_connections').doc(stateData.uid).set({
        email,
        encryptedRefreshToken: encrypt(tokens.refresh_token, options.encryptionKey()),
        connectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      res.redirect('/admin?gmail=connected');
    } catch (error) {
      console.error('Gmail OAuth callback failed', error instanceof Error ? error.message : error);
      res.redirect('/admin?gmail=error');
    }
  });

  app.get('/api/gmail/status', requireStaff, requireGmailOwner, async (req: StaffRequest, res: Response) => {
    const snap = await db.collection('gmail_connections').doc(req.authUid!).get();
    const data = snap.data();
    res.json({ connected: Boolean(data?.encryptedRefreshToken), email: data?.email || null });
  });

  app.post('/api/gmail/disconnect', requireStaff, requireGmailOwner, async (req: StaffRequest, res: Response) => {
    await db.collection('gmail_connections').doc(req.authUid!).delete();
    res.json({ disconnected: true });
  });

  app.post('/api/gmail/send', requireStaff, requireGmailOwner, async (req: StaffRequest, res: Response) => {
    const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
    const subject = typeof req.body?.subject === 'string' ? safeHeader(req.body.subject).slice(0, 180) : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'curriculum.pdf';
    const encoded = typeof req.body?.pdfBase64 === 'string' ? req.body.pdfBase64.replace(/^data:application\/pdf;base64,/i, '') : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || !subject || !body || !encoded || encoded.length > Math.ceil(MAX_PDF_BYTES * 4 / 3) + 8) {
      res.status(400).json({ error: 'Destinatario, asunto, mensaje y PDF son obligatorios. El PDF no puede superar 12 MB.' });
      return;
    }
    let pdf: Buffer;
    try { pdf = Buffer.from(encoded, 'base64'); } catch { res.status(400).json({ error: 'El PDF no es válido.' }); return; }
    if (pdf.length < 8 || pdf.length > MAX_PDF_BYTES || pdf.subarray(0, 5).toString('ascii') !== '%PDF-') {
      res.status(400).json({ error: 'El archivo adjunto debe ser un PDF válido de hasta 12 MB.' });
      return;
    }
    const connection = await db.collection('gmail_connections').doc(req.authUid!).get();
    const encrypted = connection.data()?.encryptedRefreshToken;
    if (typeof encrypted !== 'string') {
      res.status(409).json({ error: 'Primero conecta tu cuenta Gmail desde el panel.' });
      return;
    }
    try {
      const client = oauthClient(options);
      client.setCredentials({ refresh_token: decrypt(encrypted, options.encryptionKey()) });
      const gmail = google.gmail({ version: 'v1', auth: client });
      const raw = base64Url(Buffer.from(makeMimeMessage(to, subject, body, filename, pdf), 'utf8'));
      const sent = await gmail.users.messages.send({ userId: 'me', requestBody: { raw } });
      await db.collection('gmail_send_audit').add({
        uid: req.authUid,
        from: connection.data()?.email || null,
        to,
        subject,
        filename: filename.slice(0, 120),
        attachmentBytes: pdf.length,
        gmailMessageId: sent.data.id || null,
        status: 'sent',
        sentAt: FieldValue.serverTimestamp(),
      });
      res.json({ sent: true, messageId: sent.data.id || null });
    } catch (error) {
      console.error('Gmail send failed', error instanceof Error ? error.message : error);
      await db.collection('gmail_send_audit').add({
        uid: req.authUid, to, subject, filename: filename.slice(0, 120),
        attachmentBytes: pdf.length, status: 'failed', sentAt: FieldValue.serverTimestamp(),
      }).catch(() => undefined);
      res.status(502).json({ error: 'Gmail no confirmó el envío. Revisa la conexión y vuelve a intentarlo.' });
    }
  });
}
