import React, { useEffect, useMemo, useState } from 'react';
import { auth } from '../firebase';
import { Mail, Paperclip, ShieldCheck, Loader2, Send, Unplug } from 'lucide-react';

type GmailStatus = { connected: boolean; email: string | null };
type SendResult = { email: string; status: 'sent' | 'failed'; message?: string };

const VERIFIED_COMPANIES = [
  { name: 'Datwyler do Brasil', email: 'comercial.sbr@datwyler.com' },
  { name: 'Digibor Borrachas Técnicas', email: 'digibor@sinos.net' },
  { name: 'E S C Borrachas', email: 'comercial@escborrachas.com.br' },
  { name: 'Ingabor Borrachas', email: 'ingabor@ingabor.com.br' },
  { name: 'Borrachas Crepesul', email: 'crepesul@crepesul.com.br' },
  { name: 'Borrachas M&P', email: 'comercial@borrachasmep.com.br' },
  { name: 'Borrachas Pinheiro', email: 'vendas@borrachaspinheiro.com.br' },
  { name: 'Mercobor', email: 'mercobor@mercobor.com.br' },
  { name: 'Moreflex Borrachas', email: 'moreflex@moreflex.com' },
  { name: 'NG Compostos e Artefatos', email: 'contato@ngltda.com.br' },
  { name: 'Pren Flex', email: 'prenflex@prenflex.com.br' },
  { name: 'RD Flex', email: 'rdflex@rdflexacoplamentos.com' },
  { name: 'Renovadora Hoff', email: 'contato@hoff.com.br' },
  { name: 'Unique Rubber / Tipler', email: 'borrachas@tipler.com.br' },
  { name: 'BINSIT Componentes Automotivos', email: 'ferandin@binsit.com.br' },
  { name: 'Borrachas BMD', email: 'contato@borrachasbmd.com.br' },
];

async function apiRequest(path: string, init: RequestInit = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('La sesión ha caducado. Vuelve a iniciar sesión.');
  const token = await user.getIdToken();
  const response = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(init.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'La solicitud no pudo completarse.');
  return data;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el PDF.'));
    reader.onload = () => {
      const value = String(reader.result || '');
      resolve(value.includes(',') ? value.split(',')[1] : value);
    };
    reader.readAsDataURL(file);
  });
}

export default function GmailPdfSender() {
  const [status, setStatus] = useState<GmailStatus>({ connected: false, email: null });
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [sending, setSending] = useState(false);
  const [recipients, setRecipients] = useState(VERIFIED_COMPANIES.map(company => company.email).join('\\n'));
  const [subject, setSubject] = useState('Apresentação profissional – Qualidade, Processos e Gestão Industrial');
  const [body, setBody] = useState('Prezada equipe de recrutamento,\\n\\nApresento meu perfil profissional para consideração em oportunidades compatíveis com minha experiência. Atuo nas áreas de gestão da qualidade, processos, produção e cadeia de suprimentos, com experiência em sistemas de gestão, auditorias e melhoria contínua.\\n\\nEncaminho meu currículo em PDF para avaliação. Fico à disposição para fornecer informações adicionais e conversar sobre possíveis contribuições à equipe e aos objetivos da empresa.\\n\\nAtenciosamente,\\nDeuwy Robert Terán Medina');
  const [pdf, setPdf] = useState<File | null>(null);
  const [results, setResults] = useState<SendResult[]>([]);
  const [notice, setNotice] = useState('');

  const recipientList = useMemo(() => [...new Set(recipients.split(/[\n,;]+/).map(value => value.trim().toLowerCase()).filter(Boolean))], [recipients]);

  const refreshStatus = async () => {
    try { setStatus(await apiRequest('/api/gmail/status')); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'No se pudo consultar Gmail.'); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('gmail')) {
      const result = params.get('gmail');
      setNotice(result === 'connected' ? 'Gmail se conectó correctamente.' : 'No se pudo completar la conexión Gmail (' + result + '). Revisa la configuración OAuth.');
      window.history.replaceState({}, '', window.location.pathname);
    }
    void refreshStatus();
  }, []);

  const connect = async () => {
    setConnecting(true); setNotice('');
    try {
      const data = await apiRequest('/api/gmail/connect', { method: 'POST', body: '{}' });
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudo iniciar OAuth.');
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm('¿Desconectar la cuenta Gmail autorizada?')) return;
    try { await apiRequest('/api/gmail/disconnect', { method: 'POST', body: '{}' }); await refreshStatus(); setNotice('Cuenta Gmail desconectada.'); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'No se pudo desconectar Gmail.'); }
  };

  const sendBatch = async () => {
    if (!status.connected) return setNotice('Primero conecta Gmail.');
    if (!recipientList.length || recipientList.length > 20) return setNotice('Introduce entre 1 y 20 destinatarios.');
    if (!recipientList.every(email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return setNotice('Hay direcciones de correo no válidas.');
    if (!pdf || pdf.type !== 'application/pdf' || pdf.size > 12 * 1024 * 1024) return setNotice('Selecciona un PDF válido de hasta 12 MB.');
    if (!subject.trim() || !body.trim()) return setNotice('Completa el asunto y el mensaje.');
    if (!window.confirm('Se enviará un correo individual a ' + recipientList.length + ' destinatario(s), con el PDF adjunto desde ' + status.email + '. ¿Confirmas el envío?')) return;
    setSending(true); setNotice('Preparando el PDF…'); setResults([]);
    try {
      const pdfBase64 = await fileToBase64(pdf);
      const sent: SendResult[] = [];
      for (const email of recipientList) {
        try {
          await apiRequest('/api/gmail/send', {
            method: 'POST',
            body: JSON.stringify({ to: email, subject, body, filename: pdf.name, pdfBase64 }),
          });
          sent.push({ email, status: 'sent' });
        } catch (error) {
          sent.push({ email, status: 'failed', message: error instanceof Error ? error.message : 'Error de envío' });
        }
        setResults([...sent]);
      }
      const count = sent.filter(item => item.status === 'sent').length;
      setNotice('Envíos confirmados por Gmail: ' + count + ' de ' + sent.length + '. Los fallidos aparecen abajo.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'No se pudo procesar el PDF.');
    } finally { setSending(false); }
  };

  return (
    <section className="max-w-4xl space-y-6 text-white">
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 font-semibold"><Mail className="w-5 h-5 text-blue-300" /> Cuenta Gmail de envío</div>
          <p className="mt-1 text-sm text-gray-400">{loading ? 'Consultando conexión…' : status.connected ? 'Conectada: ' + status.email : 'No hay una cuenta Gmail conectada.'}</p>
        </div>
        {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : status.connected ? (
          <button onClick={disconnect} className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm hover:bg-white/5"><Unplug className="w-4 h-4" /> Desconectar</button>
        ) : (
          <button disabled={connecting} onClick={connect} className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><ShieldCheck className="w-4 h-4" /> {connecting ? 'Conectando…' : 'Conectar Gmail'}</button>
        )}
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 space-y-4">
        <div>
          <h3 className="font-semibold">Enviar currículo em PDF</h3>
          <p className="mt-1 text-sm text-gray-400">Cada empresa receberá um e-mail individual. Os demais destinatários não serão expostos.</p>
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">Destinatários (um por linha ou separados por vírgula)</span>
          <textarea value={recipients} onChange={event => setRecipients(event.target.value)} rows={5} placeholder="seleccion@empresa.com.br&#10;rh@otraempresa.com.br" className="w-full rounded-xl border border-white/10 bg-black/30 p-3 text-sm outline-none focus:border-blue-400" />
          <span className="text-xs text-gray-500">{recipientList.length} destinatário(s), máximo 20 por lote. A lista inicial contém 16 contactos publicados em diretório setorial ou página oficial.</span>\n          <div className="flex flex-wrap gap-2">{VERIFIED_COMPANIES.filter(company => recipientList.includes(company.email)).map(company => <span key={company.email} className="rounded-lg bg-white/5 px-2 py-1 text-[11px] text-gray-300">{company.name}</span>)}</div>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">Asunto</span>
          <input value={subject} onChange={event => setSubject(event.target.value)} maxLength={180} className="w-full rounded-xl border border-white/10 bg-black/30 p-3 text-sm outline-none focus:border-blue-400" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">Mensagem de apresentação</span>
          <textarea value={body} onChange={event => setBody(event.target.value)} rows={9} maxLength={8000} className="w-full rounded-xl border border-white/10 bg-black/30 p-3 text-sm outline-none focus:border-blue-400" />
        </label>
        <label className="block space-y-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">Currículo em PDF</span>
          <span className="flex items-center gap-3 rounded-xl border border-dashed border-white/20 bg-black/20 p-4 text-sm text-gray-300">
            <Paperclip className="w-5 h-5 text-blue-300" />
            <input type="file" accept="application/pdf,.pdf" onChange={event => setPdf(event.target.files?.[0] || null)} className="min-w-0 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-white" />
          </span>
          {pdf && <span className="text-xs text-gray-400">{pdf.name} · {(pdf.size / 1024 / 1024).toFixed(2)} MB</span>}
        </label>
        <button disabled={!status.connected || sending || !recipientList.length || !pdf} onClick={sendBatch} className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-5 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">
          {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {sending ? 'Enviando…' : 'Enviar currículo con PDF'}
        </button>
        {notice && <p role="status" className="rounded-xl border border-blue-400/20 bg-blue-400/10 p-3 text-sm text-blue-100">{notice}</p>}
        {results.length > 0 && <div className="space-y-2"><h4 className="text-sm font-semibold">Resultado por destinatario</h4>{results.map(item => <div key={item.email} className="flex flex-col sm:flex-row sm:justify-between gap-1 rounded-lg bg-black/20 px-3 py-2 text-xs"><span>{item.email}</span><span className={item.status === 'sent' ? 'text-emerald-300' : 'text-red-300'}>{item.status === 'sent' ? 'Envío confirmado' : item.message || 'Fallido'}</span></div>)}</div>}
      </div>
      <p className="text-xs leading-relaxed text-gray-500">Seguridad: autorización OAuth de Google, alcance exclusivo de envío, token de actualización cifrado en el servidor y acceso cliente a tokens bloqueado. El envío requiere confirmación manual en cada lote.</p>
    </section>
  );
}
