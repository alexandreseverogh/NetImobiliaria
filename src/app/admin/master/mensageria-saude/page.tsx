'use client'

import { useEffect, useState } from 'react'

interface Health {
  queue: {
    pending: number
    processing: number
    done24h: number
    failed: number
    failed1h: number
    oldestPendingSeconds: number | null
  }
  ingestLatency: { samples: number; p50Ms: number | null; p95Ms: number | null }
  generatedAt: string
}

function Card({ label, value, hint, alert }: { label: string; value: string; hint?: string; alert?: boolean }) {
  return (
    <div className={`rounded-xl border p-4 ${alert ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white'}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${alert ? 'text-red-700' : 'text-gray-900'}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </div>
  )
}

export default function MensageriaSaudePage() {
  const [data, setData] = useState<Health | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch('/api/admin/master/mensageria-saude', { cache: 'no-store' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json: Health = await res.json()
        if (!cancelled) {
          setData(json)
          setError(null)
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Erro ao carregar')
      }
    }
    load()
    const id = setInterval(load, 30_000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  const q = data?.queue
  const lat = data?.ingestLatency
  const oldestAlert = (q?.oldestPendingSeconds ?? 0) > 300

  return (
    <div className="mx-auto max-w-5xl p-6">
      <h1 className="text-xl font-bold text-gray-900">Saúde do Mensageria</h1>
      <p className="mt-1 text-sm text-gray-500">
        Fila do webhook e latência de ingestão. Atualiza a cada 30 segundos.
        {data && <> Última leitura: {new Date(data.generatedAt).toLocaleTimeString('pt-BR')}.</>}
      </p>

      {error && <p className="mt-4 rounded bg-red-50 p-3 text-sm text-red-700">Não foi possível carregar: {error}</p>}

      {data && q && lat && (
        <>
          <h2 className="mt-6 text-sm font-semibold text-gray-700">Fila de entrada (webhook)</h2>
          <div className="mt-2 grid grid-cols-2 gap-4 md:grid-cols-4">
            <Card label="Pendentes" value={String(q.pending)} />
            <Card label="Em processamento" value={String(q.processing)} />
            <Card label="Concluídos (24h)" value={String(q.done24h)} />
            <Card label="Falhas (total)" value={String(q.failed)} alert={q.failed > 0} hint={`${q.failed1h} na última hora`} />
            <Card
              label="Pendente mais antigo"
              value={q.oldestPendingSeconds == null ? '—' : `${q.oldestPendingSeconds}s`}
              alert={oldestAlert}
              hint={oldestAlert ? 'Acima de 5 min: o drenador pode estar parado' : 'Limite de alerta: 5 min'}
            />
          </div>

          <h2 className="mt-6 text-sm font-semibold text-gray-700">Latência de ingestão (este processo)</h2>
          <div className="mt-2 grid grid-cols-2 gap-4 md:grid-cols-3">
            <Card label="Amostras" value={String(lat.samples)} hint="Últimas 500 ingestões deste processo" />
            <Card label="p50" value={lat.p50Ms == null ? '—' : `${lat.p50Ms} ms`} />
            <Card label="p95" value={lat.p95Ms == null ? '—' : `${lat.p95Ms} ms`} alert={(lat.p95Ms ?? 0) > 2000} hint="Alerta acima de 2 s" />
          </div>
        </>
      )}
    </div>
  )
}
