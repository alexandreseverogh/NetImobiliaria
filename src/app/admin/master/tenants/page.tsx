'use client'

import { useState, useEffect } from 'react'
import { useApi } from '@/hooks/useApi'
import { adminFetch } from '@/lib/auth/adminFetch'
import { PlusIcon, BuildingOfficeIcon, GlobeAltIcon, Cog6ToothIcon, UsersIcon, CheckCircleIcon, PhotoIcon, Squares2X2Icon, PencilSquareIcon, IdentificationIcon, EyeIcon, EyeSlashIcon, CalendarDaysIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'

import Link from 'next/link'
import { CreateGuard, UpdateGuard } from '@/components/admin/PermissionGuard'
import ModulesListModal from '@/components/admin/master/modules/ModulesListModal'

// Máscara para CEP: XXXXX-XXX (remove caracteres inválidos, limita a 9)
function formatCep(value: string): string {
  const clean = value.replace(/\D/g, '').slice(0, 8)
  if (clean.length <= 5) return clean
  return `${clean.slice(0, 5)}-${clean.slice(5)}`
}

interface Tenant {
  id: string
  name: string
  slug: string
  logo: string | null
  logo_url: string | null
  status: string
  segment: string
  segment_id: string
  segment_name: string
  segment_color: string
  segment_icon: string
  created_at: string
  total_users: string
  cnpj_cpf: string | null
  logradouro: string | null
  numero: string | null
  complemento: string | null
  bairro: string | null
  cidade: string | null
  estado: string | null
  cep: string | null
  telefone: string | null
  admin_nome?: string
  admin_email?: string
  admin_username?: string
  active_modules: string[] | null
  calendario?: boolean
  google_email?: string | null
  duracao_visita?: number
  ai_config?: {
    groq_key?: string;
    gemini_key?: string;
    openai_key?: string;
  }
  primary_color?: string
  secondary_color?: string
}



interface Segment {
  id: string
  name: string
  slug: string
}

export default function MasterTenantsPage() {
  const { get, post, patch } = useApi()
  const [tenants, setTenants] = useState<Tenant[]>([])
  const [segments, setSegments] = useState<Segment[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [newTenant, setNewTenant] = useState({ 
    name: '', 
    slug: '', 
    segment_id: '', 
    logo: '',
    logo_mime_type: '',
    cnpj_cpf: '',
    logradouro: '',
    numero: '',
    bairro: '',
    cidade: '',
    estado: '',
    cep: '',
    telefone: '',
    email_contato: '',
    admin_nome: '',
    admin_username: '',
    admin_email: '',
    admin_password: '',
    selected_modules: [] as string[],
    ai_config: {
      groq_key: '',
      gemini_key: '',
      preferred_model: ''
    },
    primary_color: '#1A2B3C',
    secondary_color: '#F1F1F1',
    calendario: false,
    google_email: '',
    duracao_visita: 60,
    anthropic_api_key: '',
    slack_webhook_url: '',
    evolution_api_url: '',
    evolution_api_key: '',
    evolution_instance: '',
    numero_whatsapp: '', whatsapp_alerta: '',
    agent_confidence_threshold: '0.85',
  })

  const [showEditModal, setShowEditModal] = useState(false)
  const [editingTenant, setEditingTenant] = useState<any>(null)
  const [tipoAtividadeOptions, setTipoAtividadeOptions] = useState<{ id: number; nome: string }[]>([])

  // Tipos de atividade do tenant em edição (escolha do tipo que representa mensagens trocadas).
  useEffect(() => {
    const tenantId = editingTenant?.id
    if (!tenantId) { setTipoAtividadeOptions([]); return }
    adminFetch(`/api/crm/atividades/tipos?tenant_id=${tenantId}`)
      .then(r => r.json())
      .then(d => setTipoAtividadeOptions((d.tipos || d.data || []).map((t: any) => ({ id: t.id, nome: t.nome }))))
      .catch(() => setTipoAtividadeOptions([]))
  }, [editingTenant?.id])
  const [activeTab, setActiveTab] = useState<'geral' | 'modulos' | 'google_calendar' | 'meta' | 'comunicacao_ia' | 'whatsapp'>('geral')
  const [wppStatus, setWppStatus]   = useState<{ connected: boolean; qrCode?: string | null; error?: string } | null>(null)
  const [wppLoading, setWppLoading] = useState(false)
  const [editingMeta, setEditingMeta] = useState({
    pageId: '',
    pixelId: '',
    instagramActorId: '',
    website: '',
    metaAppId: '',
    metaAppSecret: '',
    metaToken: '',
    adAccountId: '',
    accessToken: '',
  })
  const [metaSavingModal, setMetaSavingModal] = useState(false)
  const [metaSavedModal, setMetaSavedModal] = useState(false)
  const [showMetaAppSecret, setShowMetaAppSecret] = useState(false)
  const [showMetaToken, setShowMetaToken] = useState(false)
  const [showEvolutionApiKey, setShowEvolutionApiKey] = useState(false)
  const [showAnthropicApiKey, setShowAnthropicApiKey] = useState(false)
  const [newTab, setNewTab] = useState<'geral' | 'modulos' | 'google_calendar' | 'comunicacao_ia'>('geral')
  const [availableModules, setAvailableModules] = useState<any[]>([])
  const [tenantModules, setTenantModules] = useState<string[]>([]) // Array de IDs de módulos ativos
  // GERA fica obrigatoriamente ligado enquanto a Mensageria estiver marcada na modularização.
  const geraLockedByMensageria = tenantModules.some(id => availableModules.some((m: any) => m.id === id && m.slug === 'mensageria'))
  const [showModulesModal, setShowModulesModal] = useState(false)
  const [tenantModulesLoaded, setTenantModulesLoaded] = useState(false)
  const [isModulesModified, setIsModulesModified] = useState(false)

  const [error, setError] = useState<string | null>(null)
  const [globalUsers, setGlobalUsers] = useState(0)
  const [showPassword, setShowPassword] = useState(false)
  const [showEditPassword, setShowEditPassword] = useState(false)
  const [showNewAdminPassword, setShowNewAdminPassword] = useState(false)
  const [resettingPassword, setResettingPassword] = useState(false)
  const [resetPasswordMsg, setResetPasswordMsg] = useState('')

  const resetAdminPassword = async () => {
    if (!editingTenant?.id) return
    if (!window.confirm('Redefinir a senha do administrador para 123456? Ele será obrigado a trocá-la no próximo login.')) return
    setResettingPassword(true)
    setResetPasswordMsg('')
    try {
      const res = await adminFetch(`/api/admin/master/tenants/${editingTenant.id}/reset-admin-password`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Erro ao resetar senha')
      setResetPasswordMsg('Senha redefinida para 123456.')
    } catch (e: any) {
      setResetPasswordMsg(e.message)
    } finally {
      setResettingPassword(false)
    }
  }
  const [isCheckingEmail, setIsCheckingEmail] = useState(false)
  const [userFound, setUserFound] = useState(false)

  const fetchData = async () => {
    try {
      setLoading(true)
      setError(null)
      const [tenantsRes, segmentsRes, modulesRes] = await Promise.all([
        get('/api/admin/master/tenants'),
        get('/api/admin/master/segments'),
        get('/api/admin/master/modules')
      ])
      
      if (tenantsRes.ok) {
        const data = await tenantsRes.json()
        setTenants(data.tenants)
        if (data.totalGlobalUsers !== undefined) {
          setGlobalUsers(data.totalGlobalUsers)
        }
      } else {
        const errData = await tenantsRes.json().catch(() => ({}))
        if (tenantsRes.status === 403) setError('Acesso Master Requerido')
        else setError(errData.error || 'Falha ao sincronizar unidades')
      }
      
      if (segmentsRes.ok) {
        const data = await segmentsRes.json()
        setSegments(data.segments)
      }

      if (modulesRes.ok) {
        const data = await modulesRes.json()
        setAvailableModules(data.modules)
      }
    } catch (error) {
      console.error('Erro ao buscar dados:', error)
      setError('Erro crítico de conexão master')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchData()
  }, [])


  const checkEmailExistence = async (email: string) => {
    if (!email || !email.includes('@')) return
    
    setIsCheckingEmail(true)
    try {
      const response = await get(`/api/admin/master/users/check?email=${email}`)
      const data = await response.json()
      
      if (data.found) {
        setNewTenant((prev: any) => ({
          ...prev,
          admin_nome: data.user.nome,
          admin_username: data.user.username
        }))
        setUserFound(true)
      } else {
        setUserFound(false)
      }
    } catch (err) {
      console.error('Erro ao verificar email:', err)
    } finally {
      setIsCheckingEmail(false)
    }
  }

  const checkEmailForEdit = async (email: string) => {
    if (!email || !email.includes('@')) return
    
    setIsCheckingEmail(true)
    try {
      const response = await get(`/api/admin/master/users/check?email=${email}`)
      const data = await response.json()
      
      if (data.found) {
        setEditingTenant((prev: any) => ({
          ...prev,
          admin_nome: data.user.nome,
          admin_username: data.user.username
        }))
        setUserFound(true)
      } else {
        setUserFound(false)
      }
    } catch (err) {
      console.error('Erro ao verificar email:', err)
    } finally {
      setIsCheckingEmail(false)
    }
  }

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTenant.segment_id) {
      alert('Selecione o segmento de negócios da empresa. Ele é obrigatório.')
      return
    }
    try {
      const response = await post('/api/admin/master/tenants', newTenant)
      if (response.ok) {
        setShowModal(false)
        setNewTenant({ 
          name: '', slug: '', segment_id: '', logo: '', logo_mime_type: '',
          cnpj_cpf: '', logradouro: '', numero: '', bairro: '', cidade: '', estado: '', cep: '', telefone: '', email_contato: '',
          admin_nome: '', admin_username: '', admin_email: '', admin_password: '',
          selected_modules: [],
          ai_config: { groq_key: '', gemini_key: '', preferred_model: '' },
          primary_color: '#1A2B3C',
          secondary_color: '#F1F1F1',
          calendario: false,
          google_email: '',
          duracao_visita: 60,
          anthropic_api_key: '',
          slack_webhook_url: '',
          evolution_api_url: '',
          evolution_api_key: '',
          evolution_instance: '',
          numero_whatsapp: '', whatsapp_alerta: '',
          agent_confidence_threshold: '0.85',
        })
        fetchData()
        alert('Empresa provisionada com sucesso!')
      } else {

        const err = await response.json()
        alert(err.error || 'Erro ao criar empresa')
      }
    } catch (error) {
      alert('Erro inesperado ao criar empresa')
    }
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      if (file.size > 1024 * 1024) {
        alert('O arquivo é muito grande. O limite para logotipos é 1MB.')
        return
      }

      const reader = new FileReader()
      reader.onloadend = () => {
        setNewTenant({
          ...newTenant,
          logo: reader.result as string,
          logo_mime_type: file.type
        })
      }
      reader.readAsDataURL(file)
    }
  }

  const handleEditFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      if (file.size > 1024 * 1024) {
        alert('Limite de 1MB excedido.')
        return
      }

      const reader = new FileReader()
      reader.onloadend = () => {
        setEditingTenant({
          ...editingTenant,
          logo: reader.result as string,
          logo_mime_type: file.type
        })
      }
      reader.readAsDataURL(file)
    }
  }

  const fetchTenantModules = async (tenantId: string) => {
    try {
      setTenantModulesLoaded(false)
      const res = await get(`/api/admin/master/tenants/${tenantId}/modules`)
      if (res.ok) {
        const data = await res.json()
        // A API devolve `assigned` (linha existe em tenant_modules), não `is_enabled`.
        const activeIds = data.modules.filter((m: any) => m.assigned).map((m: any) => m.id)
        setTenantModules(activeIds)
        setTenantModulesLoaded(true)
      }
    } catch (err) {
      console.error('Erro ao buscar módulos do tenant:', err)
      setTenantModulesLoaded(false)
    }
  }

  const handleUpdateTenant = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingTenant?.segment_id) {
      alert('Selecione o segmento de negócios da empresa. Ele é obrigatório.')
      return
    }
    try {
      const { id, ...data } = editingTenant

      // 1. Módulos primeiro, quando alterados: a validação do GERA precisa enxergar o
      // CRM/Mensageria recém-marcados. O servidor também desliga o GERA se ficar sem os dois.
      if (tenantModulesLoaded && isModulesModified) {
        const modulesResponse = await post(`/api/admin/master/tenants/${id}/modules`, {
          moduleIds: tenantModules
        })
        if (!modulesResponse.ok) {
          const errData = await modulesResponse.json().catch(() => ({}))
          alert(errData.error || 'Erro ao sincronizar módulos')
          return
        }
        const selectedSlugs = availableModules
          .filter((m: any) => tenantModules.includes(m.id))
          .map((m: any) => m.slug)
        if (!selectedSlugs.includes('crm') && !selectedSlugs.includes('mensageria')) {
          (data as any).gera_mensagens_whatsapp = false
        }
        // Com Mensageria contratada, o GERA é obrigatoriamente ligado.
        if (selectedSlugs.includes('mensageria')) {
          (data as any).gera_mensagens_whatsapp = true
        }
      }

      // 2. Dados básicos do tenant
      const response = await patch(`/api/admin/master/tenants/${id}`, data)

      if (response.ok) {
        setShowEditModal(false)
        fetchData()
        alert('Configurações Master atualizadas com sucesso!')
      } else {
        const errData = await response.json().catch(() => ({}))
        alert(errData.error || 'Erro ao sincronizar configurações');
      }
    } catch (error) {
      alert('Erro na conexão master')
    }
  }

  const toggleModule = (moduleId: string) => {
    setIsModulesModified(true)
    setTenantModules(prev => 
      prev.includes(moduleId) 
        ? prev.filter(id => id !== moduleId) 
        : [...prev, moduleId]
    )
  }

  const openModules = (tenant: any) => {
    setEditingTenant({ ...tenant })
    setActiveTab('modulos')
    setIsModulesModified(false)
    fetchTenantModules(tenant.id)
    setShowEditModal(true)
  }

  const fetchTenantMeta = async (tenantId: string) => {
    setEditingMeta({
      pageId: '', pixelId: '', instagramActorId: '', website: '',
      metaAppId: '', metaAppSecret: '', metaToken: '', adAccountId: '', accessToken: ''
    })
    try {
      const res = await get(`/api/admin/master/tenants/${tenantId}/meta-identity`)
      if (res.ok) {
        const d = await res.json()
        setEditingMeta({
          pageId: d.pageId || '',
          pixelId: d.pixelId || '',
          instagramActorId: d.instagramActorId || '',
          website: d.website || '',
          metaAppId: d.appId || '',
          metaAppSecret: d.metaAppSecret || '',
          metaToken: d.accessToken || '',
          adAccountId: d.adAccountId || '',
          accessToken: d.accessToken || '',
        })
      }
    } catch { /* silent */ }
  }

  const handleSaveMetaInModal = async () => {
    if (!editingTenant) return
    setMetaSavingModal(true)
    try {
      const res = await fetch(`/api/admin/master/tenants/${editingTenant.id}/meta-identity`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          pageId:           editingMeta.pageId,
          pixelId:          editingMeta.pixelId,
          instagramActorId: editingMeta.instagramActorId,
          website:          editingMeta.website,
          metaAppId:        editingMeta.metaAppId,
          metaAppSecret:    editingMeta.metaAppSecret,
          metaToken:        editingMeta.metaToken,
          adAccountId:      editingMeta.adAccountId,
        }),
      })
      if (res.ok) {
        setMetaSavedModal(true)
        fetchTenantMeta(editingTenant.id)
        setTimeout(() => setMetaSavedModal(false), 3000)
      } else {
        alert('Erro ao salvar configurações Meta')
      }
    } catch { alert('Erro de conexão') }
    finally { setMetaSavingModal(false) }
  }

  const openMetaTab = (tenant: any) => {
    setEditingTenant({ ...tenant })
    setActiveTab('meta')
    setIsModulesModified(false)
    fetchTenantMeta(tenant.id)
    setShowEditModal(true)
  }

  const loadWppStatus = async (tenantId: string) => {
    setWppLoading(true)
    setWppStatus(null)
    try {
      const res = await get(`/api/admin/master/tenants/${tenantId}/whatsapp`)
      const data = await res.json()
      setWppStatus(data)
    } catch {
      setWppStatus({ connected: false, error: 'Erro ao buscar status' })
    } finally {
      setWppLoading(false)
    }
  }

  const refreshQr = async (tenantId: string) => {
    setWppLoading(true)
    try {
      const res = await post(`/api/admin/master/tenants/${tenantId}/whatsapp`, { action: 'refresh_qr' })
      const data = await res.json()
      setWppStatus(prev => ({ ...prev, connected: data.connected, qrCode: data.qrCode }))
    } catch {
      // silencioso
    } finally {
      setWppLoading(false)
    }
  }

  const recriarInstancia = async (tenantId: string) => {
    if (!window.confirm('Recriar a instância do WhatsApp desta empresa? A conexão atual será removida e a empresa precisará escanear um novo QR code.')) return
    setWppLoading(true)
    try {
      const res = await post(`/api/admin/master/tenants/${tenantId}/whatsapp`, { action: 'recriar_instancia' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Erro ao recriar instância')
      setWppStatus({ connected: false, qrCode: data.qrCode, instance: data.instance })
    } catch (e: any) {
      setWppStatus(prev => ({ ...prev, error: e.message }))
    } finally {
      setWppLoading(false)
    }
  }

  const openEdit = (tenant: any) => {
    setEditingTenant({ ...tenant })
    setActiveTab('geral')
    setIsModulesModified(false)
    fetchTenantModules(tenant.id)
    fetchTenantMeta(tenant.id)
    setShowEditModal(true)
    // Reset check state
    setUserFound(false)
  }


  const stats = [
    { name: 'Total de Empresas', value: tenants.length, icon: BuildingOfficeIcon, color: 'text-blue-600' },
    { name: 'Usuários Globais', value: globalUsers || tenants.reduce((acc, t) => acc + parseInt(t.total_users || '0'), 0), icon: UsersIcon, color: 'text-purple-600' },
    { name: 'Sistemas Ativos', value: `${availableModules.length || '—'} Módulos`, icon: Squares2X2Icon, color: 'text-indigo-600', onAction: () => setShowModulesModal(true), actionLabel: 'Visualizar Módulos' },
  ]

  if (loading) return <div className="p-8 text-center bg-gray-50 min-h-screen font-black text-gray-500 uppercase tracking-widest animate-pulse">Sincronizando Ecossistema...</div>

  return (
    <>
    <div className="p-10 bg-gray-50 min-h-screen font-sans">
      <div className="max-w-7xl mx-auto">
        <div className="flex justify-between items-start mb-12">
          <div>
            <h1 className="text-4xl font-black text-gray-900 tracking-tighter uppercase">
              Governança <span className="text-blue-600">Master</span>
            </h1>
            <p className="text-gray-500 mt-2 font-medium uppercase text-xs tracking-[0.2em]">Provisionamento Multi-Segmento de Alta Disponibilidade</p>
          </div>
          <div className="flex gap-4">
             <Link href="/admin/master/modules" className="flex items-center px-6 py-3 bg-white text-indigo-600 border border-indigo-100 rounded-xl font-black shadow-sm hover:bg-indigo-50 transition-all uppercase text-[10px] tracking-widest">
                <Squares2X2Icon className="h-4 w-4 mr-2" />
                Cadastro de Módulos
             </Link>
             <CreateGuard resource="gestao-unidades">
               <button
                onClick={() => {
                  setNewTenant({
                    name: '', slug: '', segment_id: '', logo: '', logo_mime_type: '',
                    cnpj_cpf: '', logradouro: '', numero: '', bairro: '', cidade: '', estado: '', cep: '', telefone: '', email_contato: '',
                    admin_nome: '', admin_username: '', admin_email: '', admin_password: '',
                    selected_modules: [],
                    ai_config: { groq_key: '', gemini_key: '', preferred_model: '' },
                    primary_color: '#1A2B3C',
                    secondary_color: '#F1F1F1',
                    calendario: false,
                    google_email: '',
                    duracao_visita: 60,
                    anthropic_api_key: '',
                    slack_webhook_url: '',
                    evolution_api_url: '',
                    evolution_api_key: '',
                    evolution_instance: '',
                    numero_whatsapp: '', whatsapp_alerta: '',
                    agent_confidence_threshold: '0.85',
                  });
                  setUserFound(false);
                  setNewTab('geral');
                  setShowModal(true);
                }}
                className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-3 rounded-2xl flex items-center gap-2 transition-all shadow-lg active:scale-95"
              >
                <PlusIcon className="h-5 w-5" />
                Nova Empresa
              </button>
             </CreateGuard>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
          {stats.map((stat: any) => (
            <div key={stat.name} className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm flex items-center">
              <div className={`p-4 rounded-xl bg-gray-50 mr-5`}>
                <stat.icon className={`h-8 w-8 ${stat.color}`} />
              </div>
              <div className="flex-1">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">{stat.name}</p>
                <p className="text-3xl font-black text-gray-900">{stat.value}</p>
                {stat.onAction && (
                  <button
                    onClick={stat.onAction}
                    className="mt-2 text-[9px] font-black text-indigo-600 uppercase tracking-widest hover:text-indigo-800 transition-colors"
                  >
                    {stat.actionLabel}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {error && (
          <div className="bg-red-50 border-l-4 border-red-500 p-6 rounded-2xl mb-10 flex items-center justify-between">
            <div className="flex items-center">
              <div className="bg-red-500 p-2 rounded-lg mr-4">
                <Cog6ToothIcon className="h-6 w-6 text-white animate-spin" />
              </div>
              <div>
                <p className="text-[10px] font-black text-red-400 uppercase tracking-widest">Erro de Governança</p>
                <p className="text-xl font-black text-red-900 uppercase tracking-tighter">{error}</p>
              </div>
            </div>
            <button onClick={fetchData} className="px-6 py-2 bg-red-100 text-red-600 rounded-xl font-black text-[10px] uppercase hover:bg-red-200 transition-all">Reconectar</button>
          </div>
        )}

        <div className="bg-white rounded-3xl shadow-xl overflow-hidden border border-gray-100">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100">
                <th className="px-8 py-5 text-[10px] font-black text-gray-400 uppercase tracking-widest">Empresa / Identidade</th>
                <th className="px-8 py-5 text-[10px] font-black text-gray-400 uppercase tracking-widest text-center">Nicho de Negócio</th>
                <th className="px-8 py-5 text-[10px] font-black text-gray-400 uppercase tracking-widest">Usuários</th>
                <th className="px-8 py-5 text-[10px] font-black text-gray-400 uppercase tracking-widest text-center">Módulos</th>

                <th className="px-8 py-5 text-[10px] font-black text-gray-400 uppercase tracking-widest text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {tenants.length === 0 && !error ? (
                <tr>
                  <td colSpan={5} className="px-8 py-20 text-center">
                    <div className="flex flex-col items-center">
                       <BuildingOfficeIcon className="h-12 w-12 text-gray-200 mb-4" />
                       <p className="text-gray-400 font-bold uppercase text-[10px] tracking-widest">Nenhuma empresa registrada no cluster</p>
                    </div>
                  </td>
                </tr>
              ) : (
                tenants.map((tenant) => (
                  <tr key={tenant.id} className="hover:bg-blue-50/30 transition-colors">
                    <td className="px-8 py-6">
                      <div className="flex items-start">
                        <div className="h-14 w-14 rounded-2xl bg-white flex items-center justify-center mr-5 overflow-hidden border border-gray-100 shadow-sm p-1.5 shrink-0 group-hover:border-blue-200 transition-all">
                          {tenant.logo || tenant.logo_url ? (
                            <img src={tenant.logo || tenant.logo_url || ''} alt={tenant.name} className="max-h-full max-w-full object-contain" />
                          ) : (
                            <BuildingOfficeIcon className="h-7 w-7 text-gray-200" />
                          )}
                        </div>
                        <div className="flex flex-col gap-1">
                          <p className="font-black text-blue-900 uppercase text-[13px] tracking-tight group-hover:text-blue-600 transition-colors">{tenant.name}</p>
                          <p className="text-[9px] text-gray-400 font-bold lowercase tracking-widest bg-gray-50 px-2 py-0.5 rounded-full inline-block self-start opacity-75">/{tenant.slug}</p>
                          
                          {/* Administração Responsável */}
                          <div className="mt-3 flex flex-col gap-1 border-t border-gray-50 pt-2">
                             <div className="flex items-center gap-1.5">
                               <UsersIcon className="h-3 w-3 text-blue-500" />
                               <span className="text-[10px] font-black text-gray-700 uppercase tracking-tight">{tenant.admin_nome || 'Sem Responsável'}</span>
                             </div>
                             <div className="flex items-center gap-1.5 ml-0.5">
                               <GlobeAltIcon className="h-3 w-3 text-gray-300" />
                               <span className="text-[9px] font-bold text-gray-400 lowercase">{tenant.admin_email || 'n/a'}</span>
                             </div>
                             <div className="mt-1">
                                <span className="text-[8px] font-black font-mono text-blue-400 bg-blue-50/50 px-2 py-0.5 rounded border border-blue-100/50">
                                  @{tenant.admin_username || '---'}
                                </span>
                             </div>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-8 py-6">
                      <div className="flex flex-col items-center">
                        <div className="flex items-center gap-1.5 px-3 py-1 rounded-lg border shadow-sm transition-all hover:scale-105" 
                             style={{ backgroundColor: `${tenant.segment_color}10`, borderColor: `${tenant.segment_color}40`, color: tenant.segment_color }}>
                          <Squares2X2Icon className="h-3.5 w-3.5" />
                          <span className="text-[10px] font-black uppercase tracking-widest">{tenant.segment_name}</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-8 py-6">
                      <div className="flex items-center text-gray-700 font-black text-[10px]">
                        <UsersIcon className="h-4 w-4 mr-2 text-gray-400" />
                        {tenant.total_users || 0} MEMBROS
                      </div>
                    </td>
                    <td className="px-8 py-6">
                      <div className="flex flex-col gap-1.5 items-center justify-center">
                        {tenant.active_modules && tenant.active_modules.length > 0 ? (
                          tenant.active_modules.map((m: string, idx: number) => (
                            <span key={idx} className="px-3 py-1 bg-blue-50 text-blue-700 rounded-lg text-[8px] font-black uppercase tracking-widest border border-blue-100 whitespace-nowrap">
                              {m}
                            </span>
                          ))
                        ) : (
                          <span className="text-[9px] text-gray-300 font-bold uppercase italic tracking-widest">Nenhum</span>
                        )}
                      </div>
                    </td>

                    <td className="px-8 py-6 text-right">
                      <div className="flex gap-2 justify-end">
                         <UpdateGuard resource="gestao-unidades">
                           <button
                             onClick={() => openModules(tenant)}
                             className="flex items-center justify-center px-4 py-3 bg-indigo-50 text-indigo-700 rounded-xl font-black text-[9px] uppercase tracking-widest hover:bg-indigo-100 transition-all"
                           >
                             <Squares2X2Icon className="h-4 w-4 mr-2" />
                             Associar Módulos
                           </button>
                         </UpdateGuard>
                         <UpdateGuard resource="gestao-unidades">
                           <button
                             onClick={() => openEdit(tenant)}
                             className="px-4 py-3 bg-gray-900 text-white rounded-xl font-black text-[9px] uppercase tracking-widest hover:bg-black transition-all"
                           >
                             <PencilSquareIcon className="h-4 w-4" />
                           </button>
                         </UpdateGuard>
                      </div>
                      <button onClick={() => openMetaTab(tenant)} className="flex items-center gap-1 mt-2 px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100 text-[9px] font-black uppercase tracking-widest hover:bg-indigo-100 transition-all w-fit">
                        <IdentificationIcon className="h-3 w-3" />
                        Config. Meta
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col scale-in-center">
            <div className="p-8 bg-blue-600 text-white flex justify-between items-center text-xs lg:text-base">
              <div>
                <h2 className="text-xl font-black uppercase tracking-widest">Provisionar Nova Unidade</h2>
                <div className="flex gap-3 mt-4">
                   <button type="button" onClick={() => setNewTab('geral')} 
                     className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${newTab === 'geral' ? 'bg-white text-blue-700 shadow-md' : 'text-blue-100/70 hover:text-white hover:bg-white/10'}`}>
                     1. Dados Gerais
                   </button>
                   <button type="button" onClick={() => setNewTab('modulos')} 
                     className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${newTab === 'modulos' ? 'bg-white text-blue-700 shadow-md' : 'text-blue-100/70 hover:text-white hover:bg-white/10'}`}>
                     2. Modularização
                   </button>
                   <button type="button" onClick={() => setNewTab('google_calendar')} 
                     className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${newTab === 'google_calendar' ? 'bg-white text-blue-700 shadow-md' : 'text-blue-100/70 hover:text-white hover:bg-white/10'}`}>
                     <CalendarDaysIcon className="h-3 w-3" />
                     3. Google Calendar
                   </button>
                   <button type="button" onClick={() => setNewTab('comunicacao_ia')} 
                     className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${newTab === 'comunicacao_ia' ? 'bg-white text-blue-700 shadow-md' : 'text-blue-100/70 hover:text-white hover:bg-white/10'}`}>
                     <Cog6ToothIcon className="h-3.5 w-3.5" />
                     4. Comunicação e IA
                   </button>
                </div>
              </div>
              <button onClick={() => setShowModal(false)} className="bg-white/10 p-3 rounded-full hover:bg-white/20 transition-all font-black text-xs">FECHAR</button>
            </div>
            
            <form onSubmit={handleCreateTenant} className="flex-1 overflow-y-auto p-8 flex flex-col">
              {newTab === 'geral' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 animate-fade-in">
                  {/* Coluna 1: Básico */}
                  <div className="space-y-6">
                    <h4 className="text-[10px] font-black text-blue-600 uppercase tracking-widest border-l-4 border-blue-600 pl-3">Identidade & Segmento</h4>
                    <div className="space-y-4">
                      <input type="text" placeholder="Nome da Empresa (Razão Social)" value={newTenant.name} onChange={e => setNewTenant({...newTenant, name: e.target.value})}
                        className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-bold text-xs focus:ring-2 focus:ring-blue-500 transition-all" required />
                      <input type="text" placeholder="CNPJ / CPF" value={newTenant.cnpj_cpf || ''} onChange={e => setNewTenant({...newTenant, cnpj_cpf: e.target.value})}
                        className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-mono text-xs focus:ring-2 focus:ring-blue-500 transition-all" />
                      <div className="flex gap-4">
                        <input type="text" placeholder="Slug (ex: imobiliaria-x)" value={newTenant.slug} onChange={e => setNewTenant({...newTenant, slug: e.target.value.toLowerCase().replace(/\s+/g, '-')})}
                          className="flex-1 px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-mono text-xs focus:ring-2 focus:ring-blue-500 transition-all lowercase" required />
                        <select value={newTenant.segment_id} onChange={e => setNewTenant({...newTenant, segment_id: e.target.value})} required
                          className="w-40 px-4 py-4 rounded-xl bg-gray-50 border-gray-100 font-black text-[10px] uppercase cursor-pointer">
                          <option value="" disabled>SELECIONE…</option>
                          {segments.map(s => (
                            <option key={s.id} value={s.id}>{s.name.toUpperCase()}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <h4 className="text-[10px] font-black text-green-600 uppercase tracking-widest border-l-4 border-green-600 pl-3">Contatos Diretos</h4>
                    <div className="grid grid-cols-1 gap-4">
                      <input type="email" placeholder="E-mail de Contato" value={newTenant.email_contato || ''} onChange={e => setNewTenant({...newTenant, email_contato: e.target.value})}
                        className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-bold text-[10px] focus:ring-2 focus:ring-blue-500 transition-all" />
                      <input type="text" placeholder="Telefone Principal" value={newTenant.telefone || ''} onChange={e => setNewTenant({...newTenant, telefone: e.target.value})}
                        className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-bold text-[10px] focus:ring-2 focus:ring-blue-500 transition-all" />
                    </div>

                    <h4 className="text-[10px] font-black text-indigo-600 uppercase tracking-widest border-l-4 border-indigo-600 pl-3 mt-8">Engenharia de IA</h4>
                    <div className="space-y-4">
                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-black text-gray-400 ml-1">Chave API Groq (Llama / Mixtral)</label>
                        <input type="password" placeholder="gsk_..." value={newTenant.ai_config?.groq_key || ''} 
                          onChange={e => setNewTenant({...newTenant, ai_config: { ...newTenant.ai_config, groq_key: e.target.value }})}
                          className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-mono text-xs focus:ring-2 focus:ring-indigo-500 transition-all" />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-black text-gray-400 ml-1">Chave API Google (Gemini)</label>
                        <input type="password" placeholder="AIzaSy..." value={newTenant.ai_config?.gemini_key || ''} 
                          onChange={e => setNewTenant({...newTenant, ai_config: { ...newTenant.ai_config, gemini_key: e.target.value }})}
                          className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-mono text-xs focus:ring-2 focus:ring-indigo-500 transition-all" />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-black text-gray-400 ml-1">Modelo de IA Preferido</label>
                        <input type="text" placeholder="Ex: llama-3.3-70b-versatile ou gemini-2.0-flash" value={newTenant.ai_config?.preferred_model || ''} 
                          onChange={e => setNewTenant({...newTenant, ai_config: { ...newTenant.ai_config, preferred_model: e.target.value }})}
                          className={`w-full px-5 py-4 rounded-xl font-mono text-xs focus:ring-2 transition-all ${
                            (newTenant.ai_config?.preferred_model || '').startsWith('gsk_') || (newTenant.ai_config?.preferred_model || '').startsWith('AIzaSy')
                              ? 'bg-red-50 border border-red-300 focus:ring-red-400'
                              : 'bg-gray-50 border-gray-100 focus:ring-indigo-500'
                          }`} />
                      </div>
                    </div>
                  </div>

                  {/* Coluna 2: Localização */}
                  <div className="space-y-6">
                     <h4 className="text-[10px] font-black text-red-600 uppercase tracking-widest border-l-4 border-red-600 pl-3">Sede Física</h4>
                     <div className="grid grid-cols-6 gap-3">
                        <input type="text" placeholder="Rua / Logradouro" value={newTenant.logradouro || ''} onChange={e => setNewTenant({...newTenant, logradouro: e.target.value})}
                          className="col-span-4 w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px]" />
                        <input type="text" placeholder="Nº" value={newTenant.numero || ''} onChange={e => setNewTenant({...newTenant, numero: e.target.value})}
                          className="col-span-2 w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px] text-center" />
                        <input type="text" placeholder="Bairro" value={newTenant.bairro || ''} onChange={e => setNewTenant({...newTenant, bairro: e.target.value})}
                          className="col-span-3 w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px]" />
                        <input type="text" placeholder="CEP (XXXXX-XXX)" maxLength={9} value={newTenant.cep || ''} onChange={e => setNewTenant({...newTenant, cep: formatCep(e.target.value)})}
                          className="col-span-3 w-full px-4 py-3 rounded-xl bg-gray-50 font-mono text-[10px] text-center" />
                        <input type="text" placeholder="Cidade" value={newTenant.cidade || ''} onChange={e => setNewTenant({...newTenant, cidade: e.target.value})}
                          className="col-span-4 w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px]" />
                        <input type="text" placeholder="UF" maxLength={2} value={newTenant.estado || ''} onChange={e => setNewTenant({...newTenant, estado: e.target.value.toUpperCase()})}
                          className="col-span-2 w-full px-4 py-3 rounded-xl bg-gray-50 font-black text-[10px] text-center uppercase" />
                     </div>
                    <h4 className="text-[10px] font-black text-purple-600 uppercase tracking-widest border-l-4 border-purple-600 pl-3">Logo da Unidade</h4>
                    <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-2xl border-2 border-dashed border-gray-100 relative cursor-pointer">
                      <div className="h-12 w-12 bg-white rounded-lg flex items-center justify-center overflow-hidden border border-gray-200">
                        {newTenant.logo ? (
                          <img src={newTenant.logo} className="max-h-full max-w-full object-contain" />
                        ) : (
                          <PhotoIcon className="h-6 w-6 text-gray-200" />
                        )}
                      </div>
                      <div className="flex-1">
                        <p className="text-[9px] font-black text-gray-700 uppercase">Escolher Logotipo</p>
                      </div>
                      <input type="file" className="absolute inset-0 opacity-0 cursor-pointer" accept="image/*" onChange={handleFileChange} />
                    </div>

                    <h4 className="text-[10px] font-black text-blue-600 uppercase tracking-widest border-l-4 border-blue-600 pl-3">Cores da Marca (Branding)</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="flex flex-col gap-2">
                        <label className="text-[9px] font-black text-gray-400 uppercase ml-1">Cor Primária</label>
                        <div className="flex items-center gap-2">
                          <input type="color" value={newTenant.primary_color} onChange={e => setNewTenant({...newTenant, primary_color: e.target.value})}
                            className="h-10 w-20 rounded-lg cursor-pointer bg-transparent border-none" />
                          <input type="text" value={newTenant.primary_color} onChange={e => setNewTenant({...newTenant, primary_color: e.target.value})}
                            className="flex-1 px-3 py-2 rounded-lg bg-gray-50 border-gray-100 font-mono text-[10px] uppercase" />
                        </div>
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="text-[9px] font-black text-gray-400 uppercase ml-1">Cor Secundária</label>
                        <div className="flex items-center gap-2">
                          <input type="color" value={newTenant.secondary_color} onChange={e => setNewTenant({...newTenant, secondary_color: e.target.value})}
                            className="h-10 w-20 rounded-lg cursor-pointer bg-transparent border-none" />
                          <input type="text" value={newTenant.secondary_color} onChange={e => setNewTenant({...newTenant, secondary_color: e.target.value})}
                            className="flex-1 px-3 py-2 rounded-lg bg-gray-50 border-gray-100 font-mono text-[10px] uppercase" />
                        </div>
                      </div>
                    </div>

                    {/* Seção Responsável */}
                    <div className="pt-6 border-t border-gray-100 flex flex-col gap-4">
                      <h4 className="text-[10px] font-black text-blue-600 uppercase tracking-widest flex items-center">
                        <IdentificationIcon className="h-4 w-4 mr-2" />
                        Responsável pela Unidade
                      </h4>
                      <input type="email" placeholder="E-mail de Acesso" value={newTenant.admin_email} onChange={e => {setNewTenant({...newTenant, admin_email: e.target.value}); if (userFound) setUserFound(false)}}
                        onBlur={(e) => checkEmailExistence(e.target.value)} className="w-full px-5 py-4 rounded-xl bg-blue-50/30 border-blue-100 font-bold text-xs" required />
                      <input type="text" placeholder="Nome Completo" value={newTenant.admin_nome} onChange={e => setNewTenant({...newTenant, admin_nome: e.target.value})}
                        className="w-full px-5 py-4 rounded-xl bg-blue-50/30 border-blue-100 font-bold text-xs" required readOnly={userFound} />
                      <div className="grid grid-cols-2 gap-4">
                        <input type="text" placeholder="Usuário" value={newTenant.admin_username} onChange={e => setNewTenant({...newTenant, admin_username: e.target.value})}
                          className="w-full px-5 py-4 rounded-xl bg-blue-50/30 border-blue-100 font-bold text-xs" required readOnly={userFound} />
                        <div className="relative">
                          <input
                            type={showNewAdminPassword ? 'text' : 'password'}
                            placeholder="Senha"
                            aria-label="Senha"
                            value={userFound ? '' : '123456'}
                            disabled
                            readOnly
                            className="w-full px-5 py-4 pr-12 rounded-xl bg-gray-100 border-gray-200 font-bold text-xs text-gray-500 cursor-not-allowed"
                          />
                          <button
                            type="button"
                            onClick={() => setShowNewAdminPassword(!showNewAdminPassword)}
                            className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                            aria-label={showNewAdminPassword ? 'Ocultar senha' : 'Exibir senha'}
                          >
                            {showNewAdminPassword ? <EyeSlashIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                      {!userFound && (
                        <p className="text-[10px] text-blue-500 font-bold -mt-2">
                          Senha padrão de primeiro acesso: <span className="font-black">123456</span>.
                          O administrador será obrigado a trocá-la no primeiro login.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ) : newTab === 'google_calendar' ? (
                <div className="animate-fade-in space-y-8">
                  <div className="flex items-start gap-4 p-6 rounded-3xl bg-emerald-50 border border-emerald-100">
                    <div className="p-3 bg-emerald-600 rounded-2xl flex-shrink-0">
                      <CalendarDaysIcon className="h-6 w-6 text-white" />
                    </div>
                    <div>
                      <p className="text-xs font-black text-emerald-900 uppercase tracking-widest mb-1">Integração Google Calendar</p>
                      <p className="text-[10px] text-emerald-700 font-medium leading-relaxed">
                        Configure o calendário corporativo desta unidade no momento do provisionamento.
                      </p>
                    </div>
                  </div>

                  <div className="p-6 rounded-3xl border-2 transition-all cursor-pointer"
                    style={{ borderColor: newTenant.calendario ? '#059669' : '#e5e7eb', backgroundColor: newTenant.calendario ? '#f0fdf4' : '#f9fafb' }}
                    onClick={() => setNewTenant({ ...newTenant, calendario: !newTenant.calendario })}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <div className={`p-3 rounded-2xl transition-colors ${newTenant.calendario ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-400'}`}>
                          <CalendarDaysIcon className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-sm font-black text-gray-900 uppercase tracking-tight">Módulo de Agendamentos</p>
                          <p className="text-[10px] text-gray-500 font-medium mt-0.5">Habilita o fluxo de agendamento de visitas</p>
                        </div>
                      </div>
                      <div className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${ newTenant.calendario ? 'bg-emerald-600' : 'bg-gray-300'}`}>
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${ newTenant.calendario ? 'translate-x-6' : 'translate-x-1'}`} />
                      </div>
                    </div>
                  </div>

                  {newTenant.calendario && (
                    <div className="space-y-6 animate-fade-in">
                      <div>
                        <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">E-mail Google da Empresa</label>
                        <div className="relative">
                          <CalendarDaysIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-500" />
                          <input type="email" value={newTenant.google_email} onChange={e => setNewTenant({ ...newTenant, google_email: e.target.value })}
                            placeholder="empresa@gmail.com" className="w-full pl-11 pr-5 py-4 rounded-2xl bg-gray-50 border border-gray-100 font-bold text-xs" />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Duração Padrão (minutos)</label>
                        <div className="flex items-center gap-3">
                          {[30, 45, 60, 90, 120].map(min => (
                            <button key={min} type="button" onClick={() => setNewTenant({ ...newTenant, duracao_visita: min })}
                              className={`flex-1 py-3 rounded-xl text-xs font-black transition-all border-2 ${newTenant.duracao_visita === min ? 'bg-emerald-600 text-white border-emerald-600 shadow-lg' : 'bg-gray-50 text-gray-500 border-gray-100'}`}>
                              {min}m
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : newTab === 'modulos' ? (
                <div className="animate-fade-in space-y-6">
                   <div className="bg-indigo-50 p-6 rounded-[2rem] border border-indigo-100 mb-6">
                      <p className="text-xs font-black text-indigo-900 uppercase tracking-widest mb-2">Seletor de Entitlements (Motores)</p>
                      <p className="text-[10px] text-indigo-600 font-medium leading-relaxed">Selecione quais grandes motores estarão ativos.</p>
                   </div>
                   <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                     {availableModules.map((mod: any) => (
                       <label key={mod.id} className={`flex items-center p-4 rounded-2xl border-2 transition-all cursor-pointer group ${newTenant.selected_modules.includes(mod.id) ? 'border-indigo-600 bg-indigo-50/50' : 'border-gray-50 bg-gray-50/30 hover:border-gray-200'}`}>
                         <input type="checkbox" className="hidden" checked={newTenant.selected_modules.includes(mod.id)}
                           onChange={() => {
                             const current = newTenant.selected_modules;
                             if (current.includes(mod.id)) setNewTenant({...newTenant, selected_modules: current.filter(id => id !== mod.id)});
                             else setNewTenant({...newTenant, selected_modules: [...current, mod.id]});
                           }}
                         />
                         <div className={`h-8 w-8 rounded-lg flex items-center justify-center mr-3 transition-colors ${newTenant.selected_modules.includes(mod.id) ? 'bg-indigo-600 text-white' : 'bg-gray-200 text-gray-400'}`}>
                           <CheckCircleIcon className="h-5 w-5" />
                         </div>
                         <div className="flex flex-col">
                           <span className={`text-[10px] font-black uppercase tracking-tight ${newTenant.selected_modules.includes(mod.id) ? 'text-indigo-900' : 'text-gray-500'}`}>{mod.name}</span>
                           <span className="text-[8px] text-gray-400 font-medium">{mod.slug}</span>
                         </div>
                       </label>
                     ))}
                   </div>
                </div>
              ) : (
                <div className="animate-fade-in space-y-6 max-w-xl">
                  <div className="rounded-2xl p-5 text-white bg-gradient-to-r from-indigo-600 to-indigo-800">
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-0.5">Comunicação e Agentes</p>
                    <h3 className="text-base font-black">WhatsApp · Agentes · IA</h3>
                  </div>

                  <div className="space-y-4">
                    {/* ⏸️ Slack Webhook URL — desativado junto com notifySlack() (2026-09-01).
                        Estado (newTenant.slack_webhook_url) preservado — reativar descomentando. */}
                    {/* <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Slack Webhook URL</label>
                      <input type="text" value={newTenant.slack_webhook_url || ''} onChange={e => setNewTenant({ ...newTenant, slack_webhook_url: e.target.value })}
                        placeholder="https://hooks.slack.com/services/..."
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div> */}
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Evolution API URL</label>
                      <input type="text" value={newTenant.evolution_api_url || ''} onChange={e => setNewTenant({ ...newTenant, evolution_api_url: e.target.value })}
                        placeholder="http://localhost:8080"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Evolution API Key</label>
                      <input type="password" value={newTenant.evolution_api_key || ''} onChange={e => setNewTenant({ ...newTenant, evolution_api_key: e.target.value })}
                        placeholder="Chave da API Evolution"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Evolution Instance</label>
                      <input type="text" value={newTenant.evolution_instance || ''} onChange={e => setNewTenant({ ...newTenant, evolution_instance: e.target.value })}
                        placeholder="Nome da Instância"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Número WhatsApp para alertas (SLA e agentes)</label>
                      <input type="text" value={newTenant.whatsapp_alerta || ''} onChange={e => setNewTenant({ ...newTenant, whatsapp_alerta: e.target.value })}
                        placeholder="5581999999999 (DDI+DDD+número, sem espaços)"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                      <p className="text-[9px] text-gray-400 mt-1">Número que recebe os alertas (SLA estourado, agentes). Deve ser diferente do número conectado à Evolution.</p>
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Anthropic API Key (IA do Tenant)</label>
                      <input type="password" value={newTenant.anthropic_api_key || ''} onChange={e => setNewTenant({ ...newTenant, anthropic_api_key: e.target.value })}
                        placeholder="Chave Anthropic do Tenant"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Threshold de Confiança do Agente</label>
                      <input type="number" step="0.01" min="0" max="1" value={newTenant.agent_confidence_threshold} onChange={e => setNewTenant({ ...newTenant, agent_confidence_threshold: e.target.value })}
                        placeholder="0.85"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-auto pt-8 border-t border-gray-100 flex justify-end gap-4">
                <button type="button" onClick={() => setShowModal(false)}
                   className="px-8 py-4 rounded-xl font-black text-[10px] uppercase tracking-widest text-gray-400 hover:bg-gray-50 transition-all">Abortar</button>
                <button type="submit"
                   className="px-10 py-4 rounded-xl font-black text-[10px] uppercase tracking-widest bg-blue-600 text-white shadow-xl shadow-blue-500/30 hover:bg-blue-700 transition-all">Efetivar Provisionamento</button>
              </div>
            </form>
          </div>
        </div>
      )}


      {/* MODAL: EDIÇÃO 360º DE UNIDADE (SISTEMA DE ABAS) */}
      {showEditModal && editingTenant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-xl">
          <div className="bg-white rounded-[2.5rem] shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col scale-in-center">
            <div className="px-10 py-8 bg-gradient-to-r from-indigo-700 via-blue-700 to-slate-800 text-white flex justify-between items-center">
              <div>
                <h2 className="text-xl font-black uppercase tracking-tighter">{editingTenant.name}</h2>
                <div className="flex gap-3 mt-4">
                   <button type="button" onClick={() => setActiveTab('geral')} 
                     className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${activeTab === 'geral' ? 'bg-white text-indigo-700 shadow-md' : 'text-blue-200/70 hover:text-white hover:bg-white/10'}`}>
                     1. Dados Gerais
                   </button>
                   <button type="button" onClick={() => setActiveTab('modulos')} 
                     className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${activeTab === 'modulos' ? 'bg-white text-indigo-700 shadow-md' : 'text-blue-200/70 hover:text-white hover:bg-white/10'}`}>
                     2. Modularização
                   </button>
                   <button type="button" onClick={() => setActiveTab('google_calendar')}
                     className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${activeTab === 'google_calendar' ? 'bg-white text-emerald-700 shadow-md' : 'text-blue-200/70 hover:text-white hover:bg-white/10'}`}>
                     <CalendarDaysIcon className="h-3 w-3" />
                     3. Google Calendar
                   </button>
                   <button type="button" onClick={() => { setActiveTab('meta'); fetchTenantMeta(editingTenant.id) }}
                     className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${activeTab === 'meta' ? 'bg-white text-indigo-700 shadow-md' : 'text-blue-200/70 hover:text-white hover:bg-white/10'}`}>
                     <IdentificationIcon className="h-3 w-3" />
                     4. Config. Meta
                   </button>
                   <button type="button" onClick={() => setActiveTab('comunicacao_ia')}
                     className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${activeTab === 'comunicacao_ia' ? 'bg-white text-indigo-700 shadow-md' : 'text-blue-200/70 hover:text-white hover:bg-white/10'}`}>
                     <Cog6ToothIcon className="h-3.5 w-3.5" />
                     5. Comunicação e IA
                   </button>
                   <button type="button" onClick={() => { setActiveTab('whatsapp'); loadWppStatus(editingTenant.id) }}
                     className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${activeTab === 'whatsapp' ? 'bg-white text-green-700 shadow-md' : 'text-blue-200/70 hover:text-white hover:bg-white/10'}`}>
                     <span className="text-sm">📱</span>
                     6. WhatsApp
                   </button>
                </div>
              </div>
              <button onClick={() => setShowEditModal(false)} className="bg-white/15 p-3 rounded-full hover:bg-white/25 transition-all font-black text-xs border border-white/20">FECHAR</button>
            </div>
            
            <form onSubmit={handleUpdateTenant} className="flex-1 overflow-y-auto p-10 flex flex-col">
              {activeTab === 'geral' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-10 animate-fade-in">
                  <div className="space-y-8">
                     <h4 className="text-[10px] font-black text-indigo-500 uppercase tracking-widest border-l-4 border-indigo-500 pl-3">Identidade Institucional</h4>
                     <div className="space-y-4">
                        <label className="block text-[10px] font-black text-gray-400 uppercase mb-1">Razão Social</label>
                        <input type="text" value={editingTenant.name || ''} onChange={e => setEditingTenant({...editingTenant, name: e.target.value})}
                          className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-bold text-xs focus:ring-2 focus:ring-blue-500 transition-all" placeholder="Digitie o nome da empresa" />
                        
                        <label className="block text-[10px] font-black text-gray-400 uppercase mb-1">CNPJ / CPF</label>
                        <input type="text" value={editingTenant.cnpj_cpf || ''} onChange={e => setEditingTenant({...editingTenant, cnpj_cpf: e.target.value})}
                          className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-mono text-xs focus:ring-2 focus:ring-blue-500 transition-all" placeholder="00.000.000/0000-00" />
                        
                        <label className="block text-[10px] font-black text-gray-400 uppercase mb-1">Segmento Master</label>
                        <select value={editingTenant.segment_id || ''} onChange={e => setEditingTenant({...editingTenant, segment_id: e.target.value})} required
                          className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-black text-xs focus:ring-2 focus:ring-blue-500 transition-all uppercase cursor-pointer">
                          {segments.map(s => (
                            <option key={s.id} value={s.id}>{s.name.toUpperCase()}</option>
                          ))}
                        </select>
                     </div>
                     <h4 className="text-[10px] font-black text-green-500 uppercase tracking-widest border-l-4 border-green-500 pl-3">Contatos Master</h4>
                     <div className="grid grid-cols-2 gap-4">
                        <div className="col-span-2">
                          <label className="block text-[10px] font-black text-gray-400 uppercase mb-1">E-mail para Notificações</label>
                          <input type="email" value={editingTenant.email_contato || ''} onChange={e => setEditingTenant({...editingTenant, email_contato: e.target.value})}
                            className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-bold text-[10px] focus:ring-2 focus:ring-blue-500 transition-all" placeholder="contato@empresa.com.br" />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-[10px] font-black text-gray-400 uppercase mb-1">Telefone Principal</label>
                          <input type="text" value={editingTenant.telefone || ''} onChange={e => setEditingTenant({...editingTenant, telefone: e.target.value})}
                            className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-bold text-[10px] focus:ring-2 focus:ring-blue-500 transition-all" placeholder="(00) 00000-0000" />
                        </div>

                        {/* Engenharia de IA no EDIT */}
                        <div className="col-span-2 pt-4 border-t border-gray-100">
                           <h4 className="text-[10px] font-black text-indigo-500 uppercase tracking-widest mb-4">Engenharia de IA</h4>
                           <div className="space-y-4">
                              <div className="flex flex-col gap-1">
                                <label className="text-[8px] font-black text-gray-400 ml-1 uppercase">Chave API Groq (Llama / Mixtral)</label>
                                <input type="password" placeholder="gsk_..." value={editingTenant.ai_config?.groq_key || ''} 
                                  onChange={e => setEditingTenant({...editingTenant, ai_config: { ...editingTenant.ai_config, groq_key: e.target.value }})}
                                  className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-mono text-[10px] focus:ring-2 focus:ring-indigo-500 transition-all" />
                              </div>
                              <div className="flex flex-col gap-1">
                                <label className="text-[8px] font-black text-gray-400 ml-1 uppercase">Chave API Google (Gemini)</label>
                                <input type="password" placeholder="AIzaSy..." value={editingTenant.ai_config?.gemini_key || ''} 
                                  onChange={e => setEditingTenant({...editingTenant, ai_config: { ...editingTenant.ai_config, gemini_key: e.target.value }})}
                                  className="w-full px-5 py-4 rounded-xl bg-gray-50 border-gray-100 font-mono text-[10px] focus:ring-2 focus:ring-indigo-500 transition-all" />
                              </div>
                              <div className="flex flex-col gap-1">
                                <label className="text-[8px] font-black text-gray-400 ml-1 uppercase">Modelo de IA Preferido</label>
                                <input type="text" placeholder="Ex: llama-3.3-70b-versatile ou gemini-2.0-flash" value={editingTenant.ai_config?.preferred_model || ''} 
                                  onChange={e => setEditingTenant({...editingTenant, ai_config: { ...editingTenant.ai_config, preferred_model: e.target.value }})}
                                  className={`w-full px-5 py-4 rounded-xl font-mono text-[10px] focus:ring-2 transition-all ${
                                    (editingTenant.ai_config?.preferred_model || '').startsWith('gsk_') || (editingTenant.ai_config?.preferred_model || '').startsWith('AIzaSy')
                                      ? 'bg-red-50 border border-red-300 focus:ring-red-400'
                                      : 'bg-gray-50 border-gray-100 focus:ring-indigo-500'
                                  }`} />
                                {((editingTenant.ai_config?.preferred_model || '').startsWith('gsk_') || (editingTenant.ai_config?.preferred_model || '').startsWith('AIzaSy')) && (
                                  <p className="text-[9px] text-red-600 font-black ml-1">⚠️ Isso parece uma chave de API, não um nome de modelo. Insira aqui apenas o nome (ex: llama-3.3-70b-versatile).</p>
                                )}
                              </div>
                           </div>
                        </div>

                        {/* CRM — gate de escopo Minha Empresa/Cliente no Kanban (2026-08-31) */}
                        <div className="col-span-2 pt-4 border-t border-gray-100">
                           <h4 className="text-[10px] font-black text-emerald-500 uppercase tracking-widest mb-4">CRM</h4>
                           <div
                             className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl border border-gray-100 cursor-pointer"
                             onClick={() => setEditingTenant({ ...editingTenant, crm_clientes: !editingTenant?.crm_clientes })}
                           >
                             <div className="pr-4">
                               <p className="text-[9px] font-black text-gray-700 uppercase">Gerencia clientes no CRM</p>
                               <p className="text-[8px] text-gray-400 font-bold mt-0.5 leading-relaxed">
                                 Quando ativo, o Kanban (/crm/kanban) exige escolher &quot;Minha Empresa&quot;
                                 ou um cliente antes de mostrar leads. Desativado por padrão.
                               </p>
                             </div>
                             <div className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${editingTenant?.crm_clientes ? 'bg-emerald-600' : 'bg-gray-300'}`}>
                               <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${editingTenant?.crm_clientes ? 'translate-x-6' : 'translate-x-1'}`} />
                             </div>
                           </div>
                           <div
                             className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl border border-gray-100 mt-3 cursor-pointer"
                             onClick={() => setEditingTenant({ ...editingTenant, bot_ativacao_liberada: !editingTenant?.bot_ativacao_liberada })}
                           >
                             <div className="pr-4">
                               <p className="text-[9px] font-black text-gray-700 uppercase">BOT DA MENSAGERIA — ATIVAÇÃO LIBERADA</p>
                               <p className="text-[8px] text-gray-400 font-bold mt-0.5 leading-relaxed">
                                 Quando ativo, o Administrador da empresa pode ligar o bot da Mensageria. Quando desligado, o bot não pode ser ativado pela empresa (se estiver ligado, é desligado ao salvar). Editável só pelo Master. Desligado por padrão.
                               </p>
                             </div>
                             <div className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${editingTenant?.bot_ativacao_liberada ? 'bg-emerald-600' : 'bg-gray-300'}`}>
                               <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${editingTenant?.bot_ativacao_liberada ? 'translate-x-6' : 'translate-x-1'}`} />
                             </div>
                           </div>
                           <div
                             className={`flex items-center justify-between p-4 bg-gray-50 rounded-2xl border border-gray-100 mt-3 ${geraLockedByMensageria ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}
                             onClick={() => { if (!geraLockedByMensageria) setEditingTenant({ ...editingTenant, gera_mensagens_whatsapp: !editingTenant?.gera_mensagens_whatsapp }) }}
                           >
                             <div className="pr-4">
                               <p className="text-[9px] font-black text-gray-700 uppercase">GERA_MENSAGENS_WHATSAPP</p>
                               <p className="text-[8px] text-gray-400 font-bold mt-0.5 leading-relaxed">
                                 Quando ativo, as mensagens de WhatsApp são guardadas no modelo da Mensageria.
                                 Exige CRM e/ou Mensageria contratados. Desativado por padrão.
                               </p>
                               {geraLockedByMensageria && (
                                 <p className="text-[8px] text-amber-600 font-black mt-1 uppercase">
                                   Obrigatoriamente ligado: a Mensageria está contratada. Para desligar, desmarque a Mensageria em Modularização.
                                 </p>
                               )}
                             </div>
                             <div className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${editingTenant?.gera_mensagens_whatsapp || geraLockedByMensageria ? 'bg-emerald-600' : 'bg-gray-300'}`}>
                               <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${editingTenant?.gera_mensagens_whatsapp || geraLockedByMensageria ? 'translate-x-6' : 'translate-x-1'}`} />
                             </div>
                           </div>
                        </div>

                        <div className="col-span-2 pt-4 border-t border-gray-100">
                           <h4 className="text-[10px] font-black text-emerald-500 uppercase tracking-widest mb-4">Cadastro de Clientes</h4>
                           <div
                             className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl border border-gray-100 cursor-pointer mt-3"
                             onClick={() => setEditingTenant({ ...editingTenant, marketing_digital: !editingTenant?.marketing_digital })}
                           >
                             <div className="pr-4">
                               <p className="text-[9px] font-black text-gray-700 uppercase">Marketing Digital</p>
                               <p className="text-[8px] text-gray-400 font-bold mt-0.5 leading-relaxed">
                                 Quando ativo, criar/editar cliente oferece a aba &quot;Config. Meta&quot;
                                 (pixel/page/instagram/website do cliente). Desativado por padrão.
                               </p>
                             </div>
                             <div className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${editingTenant?.marketing_digital ? 'bg-emerald-600' : 'bg-gray-300'}`}>
                               <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${editingTenant?.marketing_digital ? 'translate-x-6' : 'translate-x-1'}`} />
                             </div>
                           </div>
                        </div>

                        {/* Isenção de cobrança por módulo (Stripe Billing, 2026-09-19) */}
                        <div className="col-span-2 pt-4 border-t border-gray-100">
                           <h4 className="text-[10px] font-black text-amber-500 uppercase tracking-widest mb-4">Isenção de Cobrança</h4>
                           <div className="space-y-3">
                             {([
                               { key: 'isento_marketingdigital', label: 'Marketing Digital (Campanhas)' },
                               { key: 'isento_mensageria', label: 'Mensageria' },
                               { key: 'isento_crm', label: 'CRM' },
                             ] as const).map(({ key, label }) => (
                               <div
                                 key={key}
                                 className="flex items-center justify-between p-4 bg-gray-50 rounded-2xl border border-gray-100 cursor-pointer"
                                 onClick={() => setEditingTenant({ ...editingTenant, [key]: !editingTenant?.[key] })}
                               >
                                 <p className="text-[9px] font-black text-gray-700 uppercase">{label}</p>
                                 <div className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${editingTenant?.[key] ? 'bg-amber-600' : 'bg-gray-300'}`}>
                                   <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${editingTenant?.[key] ? 'translate-x-6' : 'translate-x-1'}`} />
                                 </div>
                               </div>
                             ))}
                           </div>
                        </div>
                     </div>
                  </div>
                  <div className="space-y-8">
                     <h4 className="text-[10px] font-black text-red-500 uppercase tracking-widest border-l-4 border-red-500 pl-3">Logística Física</h4>
                     <div className="grid grid-cols-6 gap-3">
                        <div className="col-span-4">
                          <label className="text-[9px] font-black text-gray-400 uppercase">Logradouro / Rua</label>
                          <input type="text" value={editingTenant.logradouro || ''} onChange={e => setEditingTenant({...editingTenant, logradouro: e.target.value})}
                            className="w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px]" placeholder="Av. Principal" />
                        </div>
                        <div className="col-span-2">
                          <label className="text-[9px] font-black text-gray-400 uppercase">Nº</label>
                          <input type="text" value={editingTenant.numero || ''} onChange={e => setEditingTenant({...editingTenant, numero: e.target.value})}
                            className="w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px] text-center" placeholder="123" />
                        </div>
                        <div className="col-span-3">
                          <label className="text-[9px] font-black text-gray-400 uppercase">Bairro</label>
                          <input type="text" value={editingTenant.bairro || ''} onChange={e => setEditingTenant({...editingTenant, bairro: e.target.value})}
                            className="w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px]" placeholder="Centro" />
                        </div>
                        <div className="col-span-3">
                          <label className="text-[9px] font-black text-gray-400 uppercase">CEP</label>
                          <input type="text" maxLength={9} value={editingTenant.cep || ''} onChange={e => setEditingTenant({...editingTenant, cep: formatCep(e.target.value)})}
                            className="w-full px-4 py-3 rounded-xl bg-gray-50 font-mono text-[10px] text-center" placeholder="00000-000" />
                        </div>
                        <div className="col-span-4">
                          <label className="text-[9px] font-black text-gray-400 uppercase">Cidade</label>
                          <input type="text" value={editingTenant.cidade || ''} onChange={e => setEditingTenant({...editingTenant, cidade: e.target.value})}
                            className="w-full px-4 py-3 rounded-xl bg-gray-50 font-bold text-[10px]" placeholder="São Paulo" />
                        </div>
                        <div className="col-span-2">
                          <label className="text-[9px] font-black text-gray-400 uppercase">UF</label>
                          <input type="text" maxLength={2} value={editingTenant.estado || ''} onChange={e => setEditingTenant({...editingTenant, estado: e.target.value.toUpperCase()})}
                            className="w-full px-4 py-3 rounded-xl bg-gray-50 font-black text-[10px] text-center uppercase" placeholder="SP" />
                        </div>
                     </div>
                     <h4 className="text-[10px] font-black text-purple-500 uppercase tracking-widest border-l-4 border-purple-500 pl-3">Identidade Visual</h4>
                     <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-2xl border border-gray-100 relative cursor-pointer group">
                        <div className="h-14 w-14 bg-white rounded-lg flex items-center justify-center overflow-hidden border border-gray-200">
                          {editingTenant.logo || editingTenant.logo_url ? (
                            <img src={editingTenant.logo || editingTenant.logo_url || ''} className="max-h-full max-w-full object-contain" />
                          ) : (
                            <PhotoIcon className="h-6 w-6 text-gray-200" />
                          )}
                        </div>
                        <div className="flex-1">
                          <p className="text-[9px] font-black text-gray-700 uppercase">Personalizar Logotipo</p>
                          <p className="text-[8px] text-gray-400 font-bold uppercase">PNG/JPG (1MB)</p>
                        </div>
                        <input type="file" className="absolute inset-0 opacity-0 cursor-pointer" accept="image/*" onChange={handleEditFileChange} />
                     </div>

                     <h4 className="text-[10px] font-black text-blue-500 uppercase tracking-widest border-l-4 border-blue-500 pl-3">Cores da Marca (Branding)</h4>
                     <div className="grid grid-cols-2 gap-4">
                        <div className="flex flex-col gap-2">
                          <label className="text-[9px] font-black text-gray-400 uppercase ml-1">Cor Primária</label>
                          <div className="flex items-center gap-2">
                            <input type="color" value={editingTenant.primary_color || '#1A2B3C'} onChange={e => setEditingTenant({...editingTenant, primary_color: e.target.value})}
                              className="h-10 w-20 rounded-lg cursor-pointer bg-transparent border-none" />
                            <input type="text" value={editingTenant.primary_color || '#1A2B3C'} onChange={e => setEditingTenant({...editingTenant, primary_color: e.target.value})}
                              className="flex-1 px-3 py-2 rounded-lg bg-gray-50 border-gray-100 font-mono text-[10px] uppercase" />
                          </div>
                        </div>
                        <div className="flex flex-col gap-2">
                          <label className="text-[9px] font-black text-gray-400 uppercase ml-1">Cor Secundária</label>
                          <div className="flex items-center gap-2">
                            <input type="color" value={editingTenant.secondary_color || '#F1F1F1'} onChange={e => setEditingTenant({...editingTenant, secondary_color: e.target.value})}
                              className="h-10 w-20 rounded-lg cursor-pointer bg-transparent border-none" />
                            <input type="text" value={editingTenant.secondary_color || '#F1F1F1'} onChange={e => setEditingTenant({...editingTenant, secondary_color: e.target.value})}
                              className="flex-1 px-3 py-2 rounded-lg bg-gray-50 border-gray-100 font-mono text-[10px] uppercase" />
                          </div>
                        </div>
                     </div>

                     {/* Seção: Responsável pela Unidade (Contexto Master) */}
                     <div className="pt-6 border-t border-gray-100">
                        <div className="flex items-center justify-between mb-4">
                          <h4 className="text-[10px] font-black text-blue-600 uppercase tracking-widest flex items-center">
                            <IdentificationIcon className="h-4 w-4 mr-2" />
                            Responsável pela Unidade (Onboarding)
                          </h4>
                          {userFound && (
                            <span className="bg-green-100 text-green-700 text-[8px] font-black px-2 py-1 rounded-full uppercase">Identidade Verificada</span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 gap-4">
                           {/* EMAIL PRIMEIRO EM EDIÇÃO TAMBÉM */}
                           <div className="p-4 bg-blue-50/50 rounded-2xl border border-blue-100 relative">
                              <p className="text-[8px] font-black text-blue-400 uppercase mb-2">E-Mail de Acesso</p>
                              <input 
                                type="email" 
                                value={editingTenant.admin_email || ''} 
                                onChange={e => {
                                  setEditingTenant({...editingTenant, admin_email: e.target.value})
                                  if (userFound) setUserFound(false)
                                }}
                                onBlur={e => checkEmailForEdit(e.target.value)}
                                className="w-full bg-transparent border-none p-0 font-black text-[10px] text-blue-900 focus:ring-0" 
                                placeholder="admin@email.com" 
                              />
                              {isCheckingEmail && (
                                <div className="absolute right-4 top-1/2 -translate-y-1/2">
                                  <div className="animate-spin h-3 w-3 border-2 border-blue-600 border-t-transparent rounded-full"></div>
                                </div>
                              )}
                           </div>

                           <div className={`p-4 rounded-2xl border transition-all ${userFound ? 'bg-gray-100 border-transparent opacity-60' : 'bg-blue-50/50 border-blue-100'}`}>
                             <p className="text-[8px] font-black text-blue-400 uppercase mb-2">Nome Completo</p>
                             <input 
                               type="text" 
                               value={editingTenant.admin_nome || ''} 
                               onChange={e => setEditingTenant({...editingTenant, admin_nome: e.target.value})}
                               readOnly={userFound}
                               className={`w-full bg-transparent border-none p-0 font-black text-[10px] focus:ring-0 ${userFound ? 'text-gray-500' : 'text-blue-900'}`} 
                               placeholder="Nome do Admin" 
                             />
                           </div>

                           <div className="grid grid-cols-2 gap-4">
                              <div className={`p-4 rounded-2xl border transition-all ${userFound ? 'bg-gray-100 border-transparent opacity-60' : 'bg-blue-50/50 border-blue-100'}`}>
                                 <p className="text-[8px] font-black text-blue-400 uppercase mb-2">Usuário (Login)</p>
                                 <input 
                                   type="text" 
                                   value={editingTenant.admin_username || ''} 
                                   onChange={e => setEditingTenant({...editingTenant, admin_username: e.target.value})}
                                   readOnly={userFound}
                                   className={`w-full bg-transparent border-none p-0 font-black text-[10px] focus:ring-0 ${userFound ? 'text-gray-500' : 'text-blue-900'}`} 
                                   placeholder="usuario_admin" 
                                 />
                              </div>
                              <div className="p-4 bg-gray-100 rounded-2xl border border-transparent relative">
                                <p className="text-[8px] font-black text-gray-500 uppercase mb-2">Senha</p>
                                <input type="text"
                                  value={showEditPassword ? 'Senha não visível: use Resetar Senha' : '••••••••'}
                                  disabled readOnly
                                  className="w-full bg-transparent border-none p-0 font-black text-[10px] text-gray-500 focus:ring-0 pr-10 cursor-not-allowed"
                                  aria-label="Senha" />
                                <button type="button" onClick={() => setShowEditPassword(!showEditPassword)} className="absolute right-4 top-[60%] -translate-y-1/2 text-gray-400 hover:text-gray-600" aria-label={showEditPassword ? 'Ocultar senha' : 'Exibir senha'}>
                                  {showEditPassword ? <EyeSlashIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
                                </button>
                                <button type="button" onClick={resetAdminPassword} disabled={resettingPassword}
                                  className="mt-3 px-3 py-1.5 rounded-lg bg-white border border-gray-300 text-[9px] font-black uppercase tracking-widest text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                                  {resettingPassword ? 'Resetando...' : 'Resetar Senha'}
                                </button>
                                {resetPasswordMsg && <p className="text-[9px] font-bold text-gray-600 mt-2">{resetPasswordMsg}</p>}
                              </div>
                           </div>
                        </div>
                     </div>
                  </div>
                </div>
              ) : activeTab === 'google_calendar' ? (

                <div className="animate-fade-in space-y-8">
                  {/* Banner informativo */}
                  <div className="flex items-start gap-4 p-6 rounded-3xl bg-emerald-50 border border-emerald-100">
                    <div className="p-3 bg-emerald-600 rounded-2xl flex-shrink-0">
                      <CalendarDaysIcon className="h-6 w-6 text-white" />
                    </div>
                    <div>
                      <p className="text-xs font-black text-emerald-900 uppercase tracking-widest mb-1">Integração Google Calendar</p>
                      <p className="text-[10px] text-emerald-700 font-medium leading-relaxed">
                        Configure o calendário corporativo desta unidade. Quando habilitado, o botão
                        &quot;Agendar Visita&quot; aparece no CRM Kanban e os corretores podem vincular
                        seus Google Calendars individuais.
                      </p>
                    </div>
                  </div>

                  {/* Toggle: Habilitar módulo */}
                  <div className="p-6 rounded-3xl border-2 transition-all cursor-pointer"
                    style={{ borderColor: editingTenant?.calendario ? '#059669' : '#e5e7eb', backgroundColor: editingTenant?.calendario ? '#f0fdf4' : '#f9fafb' }}
                    onClick={() => setEditingTenant({ ...editingTenant, calendario: !editingTenant?.calendario })}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <div className={`p-3 rounded-2xl transition-colors ${editingTenant?.calendario ? 'bg-emerald-600 text-white' : 'bg-gray-200 text-gray-400'}`}>
                          <CalendarDaysIcon className="h-6 w-6" />
                        </div>
                        <div>
                          <p className="text-sm font-black text-gray-900 uppercase tracking-tight">Módulo de Agendamentos</p>
                          <p className="text-[10px] text-gray-500 font-medium mt-0.5">
                            Habilita o fluxo de agendamento de visitas com Google Calendar
                          </p>
                        </div>
                      </div>
                      <div className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${ editingTenant?.calendario ? 'bg-emerald-600' : 'bg-gray-300'}`}>
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform ${ editingTenant?.calendario ? 'translate-x-6' : 'translate-x-1'}`} />
                      </div>
                    </div>
                  </div>

                  {/* Campos — só aparece quando habilitado */}
                  {editingTenant?.calendario && (
                    <div className="space-y-6 animate-fade-in">
                      <div>
                        <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">
                          E-mail Google da Empresa (calendário corporativo)
                        </label>
                        <div className="relative">
                          <CalendarDaysIcon className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-emerald-500" />
                          <input
                            type="email"
                            value={editingTenant?.google_email || ''}
                            onChange={e => setEditingTenant({ ...editingTenant, google_email: e.target.value })}
                            placeholder="empresa@gmail.com"
                            className="w-full pl-11 pr-5 py-4 rounded-2xl bg-gray-50 border border-gray-100 font-bold text-xs focus:ring-2 focus:ring-emerald-500 transition-all"
                          />
                        </div>
                        <p className="text-[9px] text-gray-400 mt-2 font-medium">
                          Este e-mail Google precisa ter o calendário compartilhado com a Service Account.
                          Configure em Google Calendar → Configurações → Compartilhar este calendário.
                        </p>
                      </div>

                      <div>
                        <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">
                          Duração Padrão das Visitas (minutos)
                        </label>
                        <div className="flex items-center gap-3">
                          {[30, 45, 60, 90, 120].map(min => (
                            <button
                              key={min}
                              type="button"
                              onClick={() => setEditingTenant({ ...editingTenant, duracao_visita: min })}
                              className={`flex-1 py-3 rounded-xl text-xs font-black transition-all border-2 ${
                                (editingTenant?.duracao_visita || 60) === min
                                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-lg shadow-emerald-500/20'
                                  : 'bg-gray-50 text-gray-500 border-gray-100 hover:border-emerald-200'
                              }`}
                            >
                              {min}m
                            </button>
                          ))}
                        </div>
                        <p className="text-[9px] text-gray-400 mt-2 font-medium">
                          Define a duração de cada slot de visita exibida no calendário.
                        </p>
                      </div>

                      <div className="p-4 bg-amber-50 border border-amber-100 rounded-2xl">
                        <p className="text-[9px] font-black text-amber-700 uppercase tracking-widest mb-1">⚙️ Service Account</p>
                        <p className="text-[10px] text-amber-600 font-medium leading-relaxed">
                          Para o calendário corporativo funcionar, configure a variável <code className="bg-amber-100 px-1 rounded">GOOGLE_SERVICE_ACCOUNT_KEY</code> no arquivo <code className="bg-amber-100 px-1 rounded">.env.local</code> com a chave JSON da sua Service Account do Google Cloud Console.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

              ) : activeTab === 'meta' ? (

                <div className="animate-fade-in space-y-6 max-w-xl">
                  {/* Header */}
                  <div className="rounded-2xl p-5 text-white" style={{ background: 'linear-gradient(135deg,#6366f1,#4f46e5)' }}>
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-0.5">Identidade Meta Ads</p>
                    <h3 className="text-base font-black">Page ID · Pixel · Instagram · Site</h3>
                  </div>

                  {/* Alerta page_id ausente */}
                  {!editingMeta.pageId && (
                    <div className="flex items-start gap-3 bg-amber-50 border border-amber-200 rounded-xl p-4">
                      <ExclamationTriangleIcon className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-bold text-amber-700">Facebook Page ID não configurado</p>
                        <p className="text-xs text-amber-600 mt-0.5">Sem Page ID os criativos não podem ser enviados ao Meta.</p>
                      </div>
                    </div>
                  )}

                  <div className="space-y-4">
                    {/* Page ID */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Facebook Page ID</label>
                        <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full text-red-500 bg-red-50">Obrigatório</span>
                      </div>
                      <input type="text" value={editingMeta.pageId} onChange={e => setEditingMeta(m => ({ ...m, pageId: e.target.value }))}
                        placeholder="Ex: 105308234567890"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                      <p className="text-[11px] text-gray-400 mt-1">ID numérico da Página do Facebook deste tenant.</p>
                    </div>
                    {/* Pixel ID */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Meta Pixel ID</label>
                        <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full text-violet-500 bg-violet-50">Conversões</span>
                      </div>
                      <input type="text" value={editingMeta.pixelId} onChange={e => setEditingMeta(m => ({ ...m, pixelId: e.target.value }))}
                        placeholder="Ex: 876543210987654"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    {/* Instagram Actor ID */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Instagram Actor ID</label>
                        <span className="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full text-gray-400 bg-gray-100">Opcional</span>
                      </div>
                      <input type="text" value={editingMeta.instagramActorId} onChange={e => setEditingMeta(m => ({ ...m, instagramActorId: e.target.value }))}
                        placeholder="Ex: 17841234567890"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    {/* Website */}
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5 block">Website</label>
                      <input type="text" value={editingMeta.website} onChange={e => setEditingMeta(m => ({ ...m, website: e.target.value }))}
                        placeholder="Ex: www.imobiliaria.com.br"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                      <p className="text-[11px] text-gray-400 mt-1">Pré-preenche o Link da campanha no wizard.</p>
                    </div>
                    {/* Meta App ID */}
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5 block">Meta App ID</label>
                      <input type="text" value={editingMeta.metaAppId} onChange={e => setEditingMeta(m => ({ ...m, metaAppId: e.target.value }))}
                        placeholder="Ex: 972196948862111"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    {/* Meta App Secret */}
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5 block">Meta App Secret</label>
                      <div className="relative">
                        <input type={showMetaAppSecret ? "text" : "password"} value={editingMeta.metaAppSecret} onChange={e => setEditingMeta(m => ({ ...m, metaAppSecret: e.target.value }))}
                          placeholder="••••••••"
                          className="w-full pl-4 pr-12 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                        <button type="button" onClick={() => setShowMetaAppSecret(!showMetaAppSecret)} className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                          {showMetaAppSecret ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                        </button>
                      </div>
                    </div>
                    {/* Meta Access Token */}
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5 block">Meta Access Token (Token do administrador)</label>
                      <div className="relative">
                        <input type={showMetaToken ? "text" : "password"} value={editingMeta.metaToken} onChange={e => setEditingMeta(m => ({ ...m, metaToken: e.target.value }))}
                          placeholder={editingMeta.accessToken ? "••••••••" : "Cole seu novo token de acesso"}
                          className="w-full pl-4 pr-12 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                        <button type="button" onClick={() => setShowMetaToken(!showMetaToken)} className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                          {showMetaToken ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                        </button>
                      </div>
                      <p className="text-[11px] text-gray-400 mt-1">
                        Deixe em branco para manter o token atual.
                      </p>
                    </div>
                    {/* Meta Ad Account ID */}
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5 block">Meta Ad Account ID</label>
                      <input type="text" value={editingMeta.adAccountId} onChange={e => setEditingMeta(m => ({ ...m, adAccountId: e.target.value }))}
                        placeholder="Ex: 10150461381441874 (sem 'act_')"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                  </div>
                </div>

              ) : activeTab === 'modulos' ? (

                <div className="animate-fade-in space-y-6">
                  <div className="bg-indigo-50 p-6 rounded-[2rem] border border-indigo-100 mb-6">
                     <p className="text-xs font-black text-indigo-900 uppercase tracking-widest mb-2">Seletor de Entitlements (Motores)</p>
                     <p className="text-[10px] text-indigo-600 font-medium leading-relaxed">Selecione quais grandes motores estarão ativos para esta unidade. Os módulos habilitados liberam automaticamente suas categorias e funcionalidades internas.</p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {availableModules.map((mod: any) => (
                      <div key={mod.id} onClick={() => toggleModule(mod.id)}
                        className={`p-6 rounded-3xl border-2 transition-all cursor-pointer flex justify-between items-center group ${
                          tenantModules.includes(mod.id) ? 'border-indigo-600 bg-indigo-50 shadow-lg shadow-indigo-100' : 'border-gray-100 bg-white hover:border-indigo-200'
                        }`}>
                        <div className="flex items-center">
                          <div className={`p-3 rounded-xl mr-4 ${tenantModules.includes(mod.id) ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-400'}`}>
                             <Squares2X2Icon className="h-6 w-6" />
                          </div>
                          <div>
                            <p className="text-sm font-black text-gray-900 uppercase tracking-tight">{mod.name}</p>
                            <p className="text-[10px] text-gray-400 font-mono">IDENT: {mod.slug}</p>
                          </div>
                        </div>
                        <div className={`h-6 w-6 rounded-full flex items-center justify-center border-2 ${tenantModules.includes(mod.id) ? 'bg-indigo-600 border-indigo-600' : 'border-gray-200'}`}>
                           {tenantModules.includes(mod.id) && <CheckCircleIcon className="h-5 w-5 text-white" />}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : activeTab === 'comunicacao_ia' ? (
                <div className="animate-fade-in space-y-6 max-w-xl">
                  <div className="rounded-2xl p-5 text-white bg-gradient-to-r from-indigo-600 to-indigo-800">
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-0.5">Comunicação e Agentes</p>
                    <h3 className="text-base font-black">WhatsApp · Agentes · IA</h3>
                  </div>

                  <div className="space-y-4">
                    {/* ⏸️ Slack Webhook URL — desativado junto com notifySlack() (2026-09-01).
                        Estado (editingTenant.slack_webhook_url) preservado — reativar descomentando. */}
                    {/* <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Slack Webhook URL</label>
                      <input type="text" value={editingTenant.slack_webhook_url || ''} onChange={e => setEditingTenant({ ...editingTenant, slack_webhook_url: e.target.value })}
                        placeholder="https://hooks.slack.com/services/..."
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div> */}
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Evolution API URL</label>
                      <input type="text" value={editingTenant.evolution_api_url || ''} onChange={e => setEditingTenant({ ...editingTenant, evolution_api_url: e.target.value })}
                        placeholder="http://localhost:8080"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Evolution API Key</label>
                      <div className="relative">
                        <input type={showEvolutionApiKey ? "text" : "password"} value={editingTenant.evolution_api_key || ''} onChange={e => setEditingTenant({ ...editingTenant, evolution_api_key: e.target.value })}
                          placeholder="Chave da API Evolution"
                          className="w-full pl-4 pr-12 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                        <button type="button" onClick={() => setShowEvolutionApiKey(!showEvolutionApiKey)} className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                          {showEvolutionApiKey ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Evolution Instance</label>
                      <input type="text" value={editingTenant.evolution_instance || ''} onChange={e => setEditingTenant({ ...editingTenant, evolution_instance: e.target.value })}
                        placeholder="Nome da Instância"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Número WhatsApp para alertas (SLA e agentes)</label>
                      <input type="text" value={editingTenant.whatsapp_alerta || ''} onChange={e => setEditingTenant({ ...editingTenant, whatsapp_alerta: e.target.value })}
                        placeholder="5581999999999 (DDI+DDD+número, sem espaços)"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                      <p className="text-[9px] text-gray-400 mt-1">Número que recebe os alertas (SLA estourado, agentes). Deve ser diferente do número conectado à Evolution.</p>
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Tipo de atividade para mensagens trocadas</label>
                      <select value={editingTenant.tipo_atividade_mensagem_id ?? ''}
                        onChange={e => setEditingTenant({ ...editingTenant, tipo_atividade_mensagem_id: e.target.value ? parseInt(e.target.value, 10) : null })}
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all">
                        <option value="">Padrão (WhatsApp)</option>
                        {tipoAtividadeOptions.map(t => (
                          <option key={t.id} value={t.id}>{t.nome}</option>
                        ))}
                      </select>
                      <p className="text-[9px] text-gray-400 mt-1">Define o nome, ícone e cor das mensagens na linha do tempo do lead. Não cria atividades.</p>
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Anthropic API Key (IA do Tenant)</label>
                      <div className="relative">
                        <input type={showAnthropicApiKey ? "text" : "password"} value={editingTenant.anthropic_api_key || ''} onChange={e => setEditingTenant({ ...editingTenant, anthropic_api_key: e.target.value })}
                          placeholder="Chave Anthropic do Tenant"
                          className="w-full pl-4 pr-12 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                        <button type="button" onClick={() => setShowAnthropicApiKey(!showAnthropicApiKey)} className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                          {showAnthropicApiKey ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1 block">Threshold de Confiança do Agente</label>
                      <input type="number" step="0.01" min="0" max="1" value={editingTenant.agent_confidence_threshold || ''} onChange={e => setEditingTenant({ ...editingTenant, agent_confidence_threshold: e.target.value })}
                        placeholder="0.85"
                        className="w-full px-4 py-3 rounded-xl border border-gray-200 text-sm font-medium text-gray-900 bg-gray-50 focus:outline-none focus:ring-2 focus:ring-indigo-400 transition-all" />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="animate-fade-in space-y-6 max-w-lg">
                  <div className="rounded-2xl p-5 text-white bg-gradient-to-r from-green-600 to-emerald-700">
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-0.5">Conexão WhatsApp</p>
                    <h3 className="text-base font-black">QR Code · Status da Instância</h3>
                  </div>

                  {/* Status */}
                  <div className="flex items-center gap-3 px-4 py-3 rounded-xl border border-gray-100 bg-gray-50">
                    {wppLoading ? (
                      <div className="h-4 w-4 border-2 border-green-500 border-t-transparent rounded-full animate-spin" />
                    ) : wppStatus?.connected ? (
                      <span className="h-3 w-3 rounded-full bg-green-500 shadow-sm shadow-green-300" />
                    ) : (
                      <span className="h-3 w-3 rounded-full bg-red-400" />
                    )}
                    <span className="text-sm font-black text-gray-700">
                      {wppLoading
                        ? 'Verificando…'
                        : wppStatus?.connected
                        ? 'Conectado ao WhatsApp'
                        : wppStatus
                        ? `Desconectado${wppStatus.error ? ` — ${wppStatus.error}` : ''}`
                        : 'Clique em "Gerar QR Code" para verificar'}
                    </span>
                    <button
                      type="button"
                      onClick={() => loadWppStatus(editingTenant.id)}
                      disabled={wppLoading}
                      className="ml-auto text-[9px] font-black uppercase tracking-widest text-indigo-600 hover:text-indigo-800 disabled:opacity-40"
                    >
                      Atualizar
                    </button>
                  </div>

                  {/* QR Code */}
                  {!wppStatus?.connected && (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => refreshQr(editingTenant.id)}
                        disabled={wppLoading}
                        className="w-full py-3 rounded-xl font-black text-[10px] uppercase tracking-widest bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 transition-all"
                      >
                        {wppLoading ? 'Buscando QR…' : 'Gerar / Atualizar QR Code'}
                      </button>
                      <button
                        type="button"
                        onClick={() => recriarInstancia(editingTenant.id)}
                        disabled={wppLoading}
                        className="w-full py-3 rounded-xl font-black text-[10px] uppercase tracking-widest border border-red-300 text-red-600 hover:bg-red-50 disabled:opacity-50 transition-all"
                      >
                        Recriar instância e QR code
                      </button>
                      {wppStatus?.instance && (
                        <p className="text-[9px] text-gray-500 font-medium">Instância em uso: <span className="font-black">{wppStatus.instance}</span></p>
                      )}

                      {wppStatus?.qrCode && (
                        <div className="flex flex-col items-center gap-3 p-5 rounded-2xl border-2 border-dashed border-green-200 bg-green-50">
                          <p className="text-[10px] font-black text-green-700 uppercase tracking-widest">
                            Escaneie com o WhatsApp do número configurado
                          </p>
                          <img
                            src={wppStatus.qrCode}
                            alt="QR Code WhatsApp"
                            className="w-48 h-48 rounded-xl border border-green-100"
                          />
                          <p className="text-[9px] text-green-600 font-medium text-center">
                            Abra o WhatsApp → Configurações → Aparelhos conectados → Conectar aparelho
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                </div>
              )}

              <div className="mt-auto pt-10 border-t border-gray-100 flex justify-end gap-4">
                <button type="button" onClick={() => setShowEditModal(false)}
                   className="px-8 py-4 rounded-xl font-black text-[10px] uppercase tracking-widest text-gray-400 hover:bg-gray-50 transition-all">Cancelar</button>
                {activeTab === 'meta' ? (
                  <button type="button" onClick={handleSaveMetaInModal} disabled={metaSavingModal}
                    className="flex items-center gap-2 px-10 py-4 rounded-xl font-black text-[10px] uppercase tracking-widest bg-indigo-600 text-white shadow-xl hover:bg-indigo-700 transition-all disabled:opacity-50">
                    {metaSavedModal ? <><CheckCircleIcon className="h-4 w-4" /> Salvo!</> : metaSavingModal ? 'Salvando...' : 'Salvar Config. Meta'}
                  </button>
                ) : activeTab === 'whatsapp' ? null : (
                  <button type="submit"
                    className="px-10 py-4 rounded-xl font-black text-[10px] uppercase tracking-widest bg-indigo-600 text-white shadow-xl hover:bg-indigo-700 transition-all">Efetivar Configurações Master</button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

    </div>

    <ModulesListModal
      isOpen={showModulesModal}
      onClose={() => setShowModulesModal(false)}
      modules={availableModules}
    />
    </>
  )
}
