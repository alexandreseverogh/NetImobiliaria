'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AdminUser } from '@/lib/types/admin'
import PermissionGuard from './PermissionGuard'
import DynamicIcon from '@/components/common/DynamicIcon'
import { useSidebarMenu, type SidebarMenuWithChildren } from '@/hooks/useSidebarMenu'
import {
  Bars3Icon,
  XMarkIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ArrowsUpDownIcon,
  ChevronUpIcon,
  ArrowUturnLeftIcon
} from '@heroicons/react/24/outline'

interface AdminSidebarProps {
  open: boolean
  setOpen: (open: boolean) => void
  user: AdminUser
  onLogout: () => Promise<void>
  systemId?: string
  theme?: { mode: 'light' | 'dark'; primaryColor: string; secondaryColor?: string; tenantName?: string; logo?: string | null }
  menuItems?: SidebarMenuWithChildren[]
  loading?: boolean
  error?: string | null
  /** Recarrega a árvore de menu do consumidor (AdminLayoutContent etc.) — quando ausente,
   *  cai no reloadMenu do hook interno deste componente (fallback seguro pra quem não passa
   *  menuItems via prop e usa o hook diretamente). */
  reloadMenu?: () => void
}

export default function AdminSidebar({
  open,
  setOpen,
  user,
  onLogout,
  systemId = 'admin',
  theme,
  menuItems: propMenuItems,
  loading: propLoading,
  error: propError,
  reloadMenu: propReloadMenu
}: AdminSidebarProps) {
  const pathname = usePathname()
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [expandedMenus, setExpandedMenus] = useState<string[]>([])
  const [showReorderModal, setShowReorderModal] = useState(false)
  const [reorderCategories, setReorderCategories] = useState<{ id: string; name: string; icon: string | null }[]>([])
  const [savingReorder, setSavingReorder] = useState(false)

  // Usar dados do hook interno, mas permitir sobrescrita via props
  const hookData = useSidebarMenu(systemId)
  const menuItems = propMenuItems || hookData.menuItems
  const loading = propLoading !== undefined ? propLoading : hookData.loading
  const error = propError !== undefined ? propError : hookData.error
  const activeTheme = theme || hookData.theme
  const reloadMenu = propReloadMenu || hookData.reloadMenu

  // Reordenar Menu só faz sentido pra quem tem visão ampla da sidebar (Master, com acesso a
  // tudo, ou admin de tenant, cuja sidebar já reflete o que ele mesmo administra) — mesmo
  // critério de "admin" já usado no backend (get_sidebar_menu_for_user: role.name ILIKE
  // '%admin%'). Um atendente/corretor comum não ganha esse controle.
  const canReorderMenu = !!user?.is_system_role || !!user?.role_name?.toLowerCase().includes('admin')

  // ── Ordem pessoal das categorias da sidebar (por usuário logado) ───────────
  const openReorderModal = () => {
    setReorderCategories(menuItems.map(m => ({ id: m.id, name: m.name, icon: m.icon })))
    setShowReorderModal(true)
  }

  const moveCategoryUp = (idx: number) => {
    if (idx === 0) return
    setReorderCategories(prev => {
      const next = [...prev]
      ;[next[idx - 1], next[idx]] = [next[idx], next[idx - 1]]
      return next
    })
  }

  const moveCategoryDown = (idx: number) => {
    setReorderCategories(prev => {
      if (idx >= prev.length - 1) return prev
      const next = [...prev]
      ;[next[idx], next[idx + 1]] = [next[idx + 1], next[idx]]
      return next
    })
  }

  const saveReorder = async () => {
    setSavingReorder(true)
    try {
      const token = localStorage.getItem('admin-auth-token')
      const res = await fetch('/api/admin/sidebar/category-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ orderedIds: reorderCategories.map(c => c.id) }),
      })
      if (res.ok) {
        setShowReorderModal(false)
        reloadMenu()
      }
    } finally {
      setSavingReorder(false)
    }
  }

  const restoreDefaultOrder = async () => {
    setSavingReorder(true)
    try {
      const token = localStorage.getItem('admin-auth-token')
      const res = await fetch('/api/admin/sidebar/category-order', {
        method: 'DELETE',
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      })
      if (res.ok) {
        setShowReorderModal(false)
        reloadMenu()
      }
    } finally {
      setSavingReorder(false)
    }
  }

  const isDark = activeTheme.mode === 'dark'
  // Cor secundária da marca (#RRGGBB) vira o fundo da barra lateral. Sem ela, usa o padrão do modo.
  const HEX = /^#[0-9a-fA-F]{6}$/
  const customBg = activeTheme.secondaryColor && HEX.test(activeTheme.secondaryColor) ? activeTheme.secondaryColor : null
  // Luminância relativa: fundo escuro usa textos claros; fundo claro usa textos escuros.
  const bgIsDark = customBg
    ? (() => {
        const n = parseInt(customBg.slice(1), 16)
        const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
        const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
        return L < 0.42
      })()
    : isDark
  const sbDark = bgIsDark
  const sidebarBg = customBg
    ? 'border-r border-black/10'
    : isDark ? 'bg-[#020617] border-r border-white/5' : 'bg-white border-r border-gray-200'
  const sidebarStyle = customBg ? { backgroundColor: customBg } : undefined

  // Auto-expandir a categoria que contém a rota ativa
  useEffect(() => {
    if (!menuItems?.length) return
    const activeParents: string[] = []
    const findActive = (items: any[]) => {
      for (const item of items) {
        if (item.children?.length) {
          const childActive = item.children.some(
            (c: any) =>
              (c.path && pathname.startsWith(c.path)) ||
              (Array.isArray(c.tabs) && c.tabs.some((t: any) => t.path && pathname.startsWith(t.path)))
          )
          if (childActive) activeParents.push(String(item.id))
          findActive(item.children)
        }
      }
    }
    findActive(menuItems)
    if (activeParents.length) {
      setExpandedMenus(prev => {
        const next = [...prev]
        activeParents.forEach(id => { if (!next.includes(id)) next.push(id) })
        return next
      })
    }
  }, [menuItems, pathname])

  // Verificação de segurança para evitar erros
  if (!user || !user.nome) {
    return (
      <div className="hidden lg:flex lg:w-80 lg:flex-col lg:flex-shrink-0">
        <div style={sidebarStyle} className={`flex flex-col flex-grow ${sidebarBg} pt-8 pb-4 overflow-y-auto`}>
          <div className="flex-1 px-2 py-4">
            <p className="text-sm text-gray-500">Carregando usuário...</p>
          </div>
        </div>
      </div>
    )
  }

  // Achata todos os `path` reais cadastrados no menu (categorias têm path null, só folhas
  // navegam) — usado por isActive() pra decidir qual item é o match MAIS ESPECÍFICO pro
  // pathname atual, evitando 2 itens acesos ao mesmo tempo quando um caminho curto (ex.
  // "/crm") é prefixo real de outro item também cadastrado (ex. "/crm/config/kanban").
  const allMenuPaths: string[] = []
  const collectPaths = (items: any[]) => {
    for (const item of items) {
      if (item.path) allMenuPaths.push(item.path)
      if (item.children?.length) collectPaths(item.children)
    }
  }
  collectPaths(menuItems || [])

  const isActive = (href: string | null) => {
    if (!href) return false
    if (pathname === href) return true
    // Não é a própria página — só conta como "ancestral ativo" (ex.: lista destacada
    // enquanto se edita um registro dinâmico dela, tipo /admin/imoveis/42/edicao) se
    // NENHUM outro item do menu casar de forma mais específica com o pathname atual.
    if (!pathname.startsWith(href + '/')) return false
    const moreSpecificMatchExists = allMenuPaths.some(
      p => p !== href && p.length > href.length && (pathname === p || pathname.startsWith(p + '/'))
    )
    return !moreSpecificMatchExists
  }

  const toggleMenu = (menuId: string) => {
    setExpandedMenus(prev =>
      prev.includes(menuId)
        ? prev.filter(id => id !== menuId)
        : [...prev, menuId]
    )
  }

  const handleLogout = async () => {
    setIsLoggingOut(true)
    try {
      if (typeof window !== 'undefined') {
        const keysToRemove = [
          'auth-token',
          'user-data',
          'public-auth-token',
          'public-user-data',
          'admin-auth-token',
          'admin-user-data',
          'admin-last-auth-user'
        ]
        keysToRemove.forEach(k => localStorage.removeItem(k))
        window.dispatchEvent(new Event('admin-auth-changed'))
      }
      await onLogout()
    } catch (error) {
      console.error('Erro no logout:', error)
      window.location.href = '/admin/login'
    } finally {
      setIsLoggingOut(false)
    }
  }

  const renderMenuItem = (item: SidebarMenuWithChildren, level: number = 0) => {
    const hasChildren = item.children && item.children.length > 0
    const isExpanded = expandedMenus.includes(item.id)
    // Item de Grupo (ver /admin/master/feature-groups): o `path` do node é só a aba PADRÃO —
    // navegar pra uma aba irmã (via <HorizontalTabsBar/>) não deveria apagar o destaque do
    // grupo na sidebar. Considera ativo também se o pathname atual bate com QUALQUER aba dele.
    const groupTabs = (item as any).isGroup && Array.isArray((item as any).tabs) ? (item as any).tabs as { path: string }[] : null
    const isActiveItem = (item.path ? isActive(item.path) : false) ||
      !!(groupTabs && groupTabs.some(t => t.path === pathname))

    if (!item.path) {
      return (
        <div key={item.id}>
          <button
            onClick={() => toggleMenu(item.id)}
            className={`group flex items-center w-full px-2 py-2.5 text-sm font-black rounded-xl transition-all text-left ${isExpanded ? (sbDark ? 'bg-white/5' : 'bg-gray-50') : ''} ${
              sbDark ? 'text-gray-300/80 hover:bg-white/5 hover:text-white' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
            }`}
            style={{ 
              paddingLeft: `${12 + level * 16}px`,
            }}
          >
            <div 
              className={`mr-3 p-1.5 rounded-lg transition-all duration-300`}
              style={{ color: isExpanded ? activeTheme.primaryColor : undefined }}
            >
              <DynamicIcon
                iconName={item.icon ?? ''}
                className={`h-5 w-5 flex-shrink-0 transition-colors ${isExpanded ? '' : 'text-gray-400 group-hover:text-gray-500'}`}
              />
            </div>
            <span className="flex-1 uppercase text-sm mt-0.5 font-black italic leading-tight">
              {item.name}
            </span>
            {hasChildren && (isExpanded ? (
              <ChevronDownIcon className="h-4 w-4 mt-1" />
            ) : (
              <ChevronRightIcon className="h-4 w-4 mt-1" />
            ))}
          </button>
          {isExpanded && hasChildren && (
            <div className="space-y-1 mt-1">
              {item.children!.map(child => renderMenuItem(child, level + 1))}
            </div>
          )}
        </div>
      )
    }

    return (
      <div key={item.id}>
        <div className="relative group">
          <Link
            href={item.path}
            onClick={(e) => {
              if (hasChildren && !item.path) {
                e.preventDefault();
                toggleMenu(item.id);
              }
            }}
            className={`group flex items-center px-2 py-2.5 text-sm font-black rounded-xl transition-all duration-300 uppercase italic ${
              isActiveItem
                ? 'text-white shadow-lg scale-[1.02]'
                : sbDark ? 'text-gray-400 hover:bg-white/5 hover:text-white' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
            }`}
            style={{ 
              backgroundColor: isActiveItem ? activeTheme.primaryColor : undefined,
              paddingLeft: `${12 + level * 16}px`,
              boxShadow: isActiveItem ? `0 10px 15px -3px ${activeTheme.primaryColor}40` : undefined
            }}
          >
            <div 
              className={`mr-3 p-1.5 rounded-lg transition-all duration-300 ${isActiveItem ? 'bg-white/20' : ''}`}
              style={{ color: isActiveItem ? '#FFF' : activeTheme.primaryColor }}
            >
              <DynamicIcon
                iconName={item.icon ?? ''}
                className="h-5 w-5 flex-shrink-0"
              />
            </div>
            <span className="leading-tight flex-1">{item.name}</span>
            {!!item.badge_count && item.badge_count > 0 && (
              <span className="ml-2 flex-shrink-0 min-w-[1.25rem] h-5 px-1 flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-black leading-none">
                {item.badge_count > 99 ? '99+' : item.badge_count}
              </span>
            )}
          </Link>

          {hasChildren && (
            <button
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleMenu(item.id);
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 hover:bg-white/10 rounded"
            >
              {isExpanded ? <ChevronDownIcon className="h-4 w-4" /> : <ChevronRightIcon className="h-4 w-4" /> }
            </button>
          )}
        </div>

        {isExpanded && hasChildren && (
          <div className="space-y-1 mt-1">
            {item.children!.map(child => renderMenuItem(child, level + 1))}
          </div>
        )}
      </div>
    )
  }

  if (loading) {
    return (
      <div className="hidden lg:flex lg:w-80 lg:flex-col lg:flex-shrink-0">
        <div style={sidebarStyle} className={`flex flex-col flex-grow ${sidebarBg} pt-8 pb-4 overflow-y-auto`}>
          <div className="flex-1 px-2 py-4">
            <p className="text-sm text-gray-500">Carregando menu...</p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <>
      {/* Mobile Sidebar */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="fixed inset-0 bg-gray-600/75 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <div style={sidebarStyle} className={`fixed inset-y-0 left-0 flex w-72 flex-col ${sidebarBg} shadow-2xl transition-transform`}>
            <div className="flex h-16 items-center justify-between px-6 border-b border-gray-100">
              <span className="text-xs font-black uppercase tracking-widest text-gray-400">Menu de Navegação</span>
              <button onClick={() => setOpen(false)} className="text-gray-500 hover:text-gray-700">
                <XMarkIcon className="h-6 w-6" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto py-6 px-4">
               <div className="mb-8 px-2">
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400 mb-1">Unidade Logada</p>
                  <h3 className="text-lg font-black uppercase italic tracking-tighter text-gray-900 leading-none">
                    {activeTheme.tenantName}
                  </h3>
               </div>
               <nav className="space-y-1">
                 {menuItems.map(item => renderMenuItem(item))}
               </nav>
            </div>
            <div className="p-4 border-t border-gray-100">
              <button onClick={onLogout} className="w-full py-3 px-4 flex items-center text-red-600 font-black uppercase italic text-xs tracking-widest hover:bg-red-50 rounded-xl transition-all">
                <XMarkIcon className="h-4 w-4 mr-2" /> Sair do Sistema
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Sidebar */}
      {/* sticky top-16 + h-[calc(100vh-4rem)] em vez de top-0/h-screen: o AdminHeader acima é
          sticky h-16 (64px) e ocupa espaço normal de documento — h-screen aqui somaria +64px
          além da viewport, criando scroll fantasma na janela inteira do painel admin. */}
      <aside style={sidebarStyle} className={`hidden lg:flex lg:w-80 lg:flex-col lg:flex-shrink-0 h-[calc(100vh-4rem)] sticky top-16 ${sidebarBg} overflow-hidden shadow-sm`}>
        <div className="px-6 py-10 flex items-center justify-between gap-3 group cursor-pointer border-b border-gray-50">
          <div className="overflow-hidden min-w-0">
             <p className="text-[9px] font-black uppercase tracking-[0.2em] text-gray-400 mb-0.5">Unidade Logada</p>
             <h2 className="text-sm font-black uppercase italic tracking-tighter text-gray-900 truncate leading-tight group-hover:text-blue-600 transition-colors">
               {activeTheme.tenantName || 'Net Imobiliária'}
             </h2>
          </div>
          {/* Logomarca do tenant logado (à direita do nome). Sem logo próprio, cai na
              logomarca compacta da plataforma — nunca fica um quadrado vazio. */}
          <img
            src={activeTheme.logo || '/Assets/artemis9/artemis9_logo_sidebar_compacta.png'}
            alt={activeTheme.tenantName || 'Logomarca'}
            className="flex-shrink-0 h-10 w-auto max-w-[7.5rem] object-contain transition-transform duration-500 group-hover:scale-105"
          />
        </div>

        {canReorderMenu && menuItems.length > 1 && (
          <div className="px-6 pt-4 -mb-2">
            <button
              onClick={openReorderModal}
              title="Personalizar a ordem das categorias na sua sidebar"
              className={`w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all ${
                sbDark ? 'text-white/40 hover:text-white/70 hover:bg-white/5' : 'text-gray-400 hover:text-gray-600 hover:bg-gray-50'
              }`}
            >
              <ArrowsUpDownIcon className="h-3.5 w-3.5" /> Reordenar Menu
            </button>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-4 py-8 space-y-6 custom-scrollbar">
          {menuItems.map(item => renderMenuItem(item))}
        </nav>

        <div className="p-6 border-t border-gray-50">
           <button 
             onClick={onLogout}
             className="w-full flex items-center justify-center px-4 py-4 rounded-2xl bg-gray-50 text-red-600 text-[10px] font-black uppercase tracking-[0.2em] italic hover:bg-red-50 hover:text-red-700 transition-all border border-transparent hover:border-red-100"
           >
             Encerrar Sessão
           </button>
        </div>
      </aside>

      {/* Modal: ordem PESSOAL das categorias — preferência individual do usuário logado,
          distinta da ordem global curada pelo Master em /admin/master/cockpit. */}
      {showReorderModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm" onClick={() => setShowReorderModal(false)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="px-6 py-5 border-b border-gray-100">
              <h3 className="font-black text-slate-900 text-sm uppercase tracking-widest flex items-center gap-2">
                <ArrowsUpDownIcon className="h-4 w-4 text-blue-500" /> Reordenar Menu
              </h3>
              <p className="text-[10px] text-slate-400 mt-1">
                Só muda a sua própria sidebar — outros usuários continuam vendo a ordem padrão.
              </p>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {reorderCategories.map((cat, idx) => (
                <div key={cat.id} className="flex items-center gap-2 p-2 rounded-xl border border-transparent hover:bg-slate-50">
                  <div className="flex flex-col gap-0 shrink-0">
                    <button
                      onClick={() => moveCategoryUp(idx)}
                      disabled={idx === 0}
                      title="Mover para cima"
                      className="p-0.5 rounded text-blue-400 hover:text-blue-700 hover:bg-blue-100 disabled:opacity-20 disabled:cursor-not-allowed transition-all"
                    >
                      <ChevronUpIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => moveCategoryDown(idx)}
                      disabled={idx === reorderCategories.length - 1}
                      title="Mover para baixo"
                      className="p-0.5 rounded text-blue-400 hover:text-blue-700 hover:bg-blue-100 disabled:opacity-20 disabled:cursor-not-allowed transition-all"
                    >
                      <ChevronDownIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <span className="text-[9px] font-black text-slate-300 w-4 shrink-0 text-center">{idx + 1}</span>
                  <span className="flex-1 min-w-0 text-xs font-bold text-slate-800 truncate">{cat.name}</span>
                </div>
              ))}
            </div>
            <div className="p-4 border-t border-gray-100 flex items-center gap-2">
              <button
                onClick={restoreDefaultOrder}
                disabled={savingReorder}
                title="Voltar pra ordem padrão da plataforma"
                className="flex items-center gap-1 px-3 py-2.5 text-slate-400 hover:text-slate-600 text-[9px] font-black uppercase tracking-wider rounded-xl hover:bg-slate-50 transition-all disabled:opacity-50"
              >
                <ArrowUturnLeftIcon className="h-3.5 w-3.5" /> Padrão
              </button>
              <button
                onClick={() => setShowReorderModal(false)}
                className="flex-1 py-2.5 text-slate-500 font-bold hover:bg-gray-100 rounded-xl transition-all text-xs"
              >
                Cancelar
              </button>
              <button
                onClick={saveReorder}
                disabled={savingReorder}
                className="flex-[2] py-2.5 bg-blue-600 text-white font-black rounded-xl shadow-lg shadow-blue-500/30 hover:bg-blue-700 transition-all text-xs disabled:opacity-50"
              >
                {savingReorder ? 'Salvando...' : '✓ Salvar Ordem'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}