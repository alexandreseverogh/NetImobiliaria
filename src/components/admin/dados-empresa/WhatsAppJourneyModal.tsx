'use client';

import { useEffect, useState } from 'react';

const STORAGE_KEY = 'dados-empresa-whatsapp-journey-visto';

const STEPS = [
  {
    title: 'Escolha "Evolution (padrão)"',
    text: 'Na aba Comunicação, mantenha a opção Evolution selecionada. Ela conecta o WhatsApp Business da sua empresa.',
  },
  {
    title: 'Clique em "Conectar WhatsApp"',
    text: 'A plataforma cria sozinha a sua conexão com o WhatsApp e exibe um QR code. Você não precisa digitar URL, nome da instância nem chave: isso é gerado automaticamente e fica guardado sem ser exibido.',
  },
  {
    title: 'Escaneie o QR code no celular',
    text: 'No celular, abra o WhatsApp Business > Configurações (ou ⋮) > Dispositivos conectados > Conectar um dispositivo, e aponte a câmera para o QR code da tela.',
  },
  {
    title: 'Pronto: aguarde a confirmação',
    text: 'Quando o WhatsApp confirmar a conexão, o status muda para conectado. Mensagens recebidas no seu número passam a aparecer na Central de Mensagens e viram leads no CRM, se o módulo estiver contratado.',
  },
];

export default function WhatsAppJourneyModal() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.localStorage.getItem(STORAGE_KEY)) setOpen(true);
  }, []);

  // Reabre o guia pelo evento disparado pelo botão de ajuda da página.
  useEffect(() => {
    const reabrir = () => setOpen(true);
    window.addEventListener('abrir-guia-whatsapp', reabrir);
    return () => window.removeEventListener('abrir-guia-whatsapp', reabrir);
  }, []);

  const fechar = () => {
    window.localStorage.setItem(STORAGE_KEY, '1');
    setOpen(false);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-navy-dark/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-journey-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white shadow-2xl border-2 border-gold-premium">
        <div className="bg-navy-dark rounded-t-3xl px-8 py-6">
          <p className="text-[10px] font-black text-gold-premium uppercase tracking-[0.3em] mb-2">
            Antes de começar
          </p>
          <h2 id="whatsapp-journey-title" className="text-2xl font-black text-white tracking-tight">
            Como conectar o WhatsApp da sua empresa
          </h2>
          <p className="text-gray-300 text-sm mt-2">
            Você só precisa escanear um QR code com o seu celular. Os dados técnicos são feitos pela plataforma.
          </p>
        </div>

        <ol className="px-8 py-6 space-y-5">
          {STEPS.map((step, i) => (
            <li key={step.title} className="flex gap-4">
              <span className="flex-shrink-0 h-9 w-9 rounded-full bg-gold-premium text-navy-dark font-black flex items-center justify-center">
                {i + 1}
              </span>
              <div>
                <p className="font-black text-gray-900 text-sm uppercase tracking-wide">{step.title}</p>
                <p className="text-gray-600 text-sm mt-1 leading-relaxed">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mx-8 mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-xs font-black text-amber-800 uppercase tracking-wider mb-1">Atenção</p>
          <p className="text-sm text-amber-900">
            Não é preciso preencher URL do servidor, nome da instância nem chave da Evolution. Esses campos são
            preenchidos sozinhos quando você conecta. Se algo não funcionar, fale com o administrador da plataforma.
          </p>
        </div>

        <div className="px-8 pb-8 flex justify-end">
          <button
            type="button"
            onClick={fechar}
            className="px-6 py-3 rounded-xl bg-gold-premium text-navy-dark font-black text-xs uppercase tracking-widest shadow-md hover:opacity-90"
          >
            Entendi, vamos começar
          </button>
        </div>
      </div>
    </div>
  );
}
