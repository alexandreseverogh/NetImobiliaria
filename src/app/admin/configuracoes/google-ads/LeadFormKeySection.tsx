'use client';

import React, { useEffect, useState } from 'react';

const API = '/api/admin/configuracoes/google-ads/lead-form-key';

type Status = {
  accountConfigured: boolean;
  hasKey: boolean;
  maskedKey: string | null;
  webhookUrl: string;
};

/**
 * Webhook de Lead Form do Google Ads. A chave é gerada aqui e colada no Google Ads
 * (Lead Form > Exportar leads > Webhook). Ela aparece completa só logo após gerar.
 */
export default function LeadFormKeySection() {
  const [status, setStatus] = useState<Status | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState<'key' | 'url' | null>(null);

  async function load() {
    const res = await fetch(API);
    if (res.ok) setStatus(await res.json());
  }

  useEffect(() => {
    load();
  }, []);

  async function generate() {
    if (status?.hasKey && !confirm('Gerar uma nova chave? A chave atual deixa de funcionar e o Google Ads precisará ser atualizado.')) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch(API, { method: 'POST' });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: data.error || 'Erro ao gerar a chave.' });
    setNewKey(data.key);
    setMsg({ ok: true, text: 'Chave gerada. Copie agora: depois ela fica mascarada.' });
    load();
  }

  async function remove() {
    if (!confirm('Remover a chave? Os leads de Lead Form deixam de ser recebidos até uma nova chave ser configurada.')) return;
    setBusy(true);
    await fetch(API, { method: 'DELETE' });
    setBusy(false);
    setNewKey(null);
    setMsg({ ok: true, text: 'Chave removida.' });
    load();
  }

  async function copy(text: string, which: 'key' | 'url') {
    await navigator.clipboard.writeText(text);
    setCopied(which);
    setTimeout(() => setCopied(null), 1500);
  }

  if (!status) return null;

  return (
    <div className="mt-6 bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-4">
      <div>
        <h2 className="text-sm font-black text-gray-900">Lead Form (formulário dentro do anúncio)</h2>
        <p className="text-xs text-gray-500 mt-1">
          Os leads que o cliente preenche dentro do anúncio do Google chegam aqui, com a campanha atribuída.
        </p>
      </div>

      {!status.accountConfigured && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
          Configure e salve primeiro as credenciais da conta Google Ads acima.
        </p>
      )}

      {status.accountConfigured && (
        <>
          <div className="space-y-1">
            <label className="text-xs font-bold text-gray-600">1. URL do webhook (cole no Google Ads)</label>
            <div className="flex gap-2">
              <input readOnly value={status.webhookUrl} className="flex-1 px-3 py-2 text-xs font-mono border border-gray-200 rounded-lg bg-gray-50" />
              <button type="button" onClick={() => copy(status.webhookUrl, 'url')} className="px-3 py-2 text-xs font-bold border border-gray-300 rounded-lg hover:bg-gray-50">
                {copied === 'url' ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-gray-600">2. Chave secreta (a mesma no Google Ads)</label>
            {newKey ? (
              <div className="flex gap-2">
                <input readOnly value={newKey} className="flex-1 px-3 py-2 text-xs font-mono border border-emerald-300 rounded-lg bg-emerald-50" />
                <button type="button" onClick={() => copy(newKey, 'key')} className="px-3 py-2 text-xs font-bold border border-gray-300 rounded-lg hover:bg-gray-50">
                  {copied === 'key' ? 'Copiado' : 'Copiar'}
                </button>
              </div>
            ) : (
              <p className="text-xs font-mono text-gray-700">{status.hasKey ? status.maskedKey : 'Nenhuma chave gerada ainda.'}</p>
            )}
          </div>

          <div className="flex gap-2 pt-1">
            <button type="button" disabled={busy} onClick={generate} className="px-4 py-2 text-xs font-black rounded-lg bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-50">
              {status.hasKey ? 'Gerar nova chave' : 'Gerar chave'}
            </button>
            {status.hasKey && (
              <button type="button" disabled={busy} onClick={remove} className="px-4 py-2 text-xs font-bold rounded-lg border border-red-300 text-red-600 hover:bg-red-50 disabled:opacity-50">
                Remover chave
              </button>
            )}
          </div>

          {msg && (
            <p className={`text-xs font-bold ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>
          )}
        </>
      )}
    </div>
  );
}
