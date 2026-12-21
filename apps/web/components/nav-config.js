import {
  LayoutDashboard, Crown, Bot, Workflow, ListChecks, FolderKanban, Clapperboard, Megaphone, Handshake,
  Wallet, LifeBuoy, ClipboardList, BookOpen, Plug, BarChart3, ShieldCheck, Settings,
} from 'lucide-react';

/**
 * Main navigation. `phase` marks modules not built yet: they render disabled with a
 * phase label instead of linking to a fake page. `area` marks parts that an admin opens per person.
 */
export const NAV = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard, href: '' },
  { key: 'ceo', label: 'AI CEO', icon: Crown, href: '/ceo' },
  { key: 'agents', label: 'Agents', icon: Bot, href: '/agents' },
  { key: 'workflows', label: 'Workflows', icon: Workflow, href: '/workflows' },
  { key: 'tasks', label: 'Tasks', icon: ListChecks, href: '/tasks' },
  { key: 'projects', label: 'Projects', icon: FolderKanban, href: '/projects' },
  { key: 'creator', label: 'Creator Studio', icon: Clapperboard, href: '/creator' },
  { key: 'marketing', label: 'Marketing', icon: Megaphone, href: '/marketing' },
  { key: 'sales', label: 'Sales', icon: Handshake, href: '/sales', area: 'sales' },
  { key: 'finance', label: 'Finance', icon: Wallet, href: '/finance', area: 'finance' },
  { key: 'support', label: 'Customer Support', icon: LifeBuoy, href: '/support', area: 'support' },
  { key: 'operations', label: 'Operations', icon: ClipboardList, href: '/operations' },
  { key: 'knowledge', label: 'Knowledge Base', icon: BookOpen, href: '/knowledge' },
  { key: 'integrations', label: 'Integrations', icon: Plug, href: '/integrations' },
  { key: 'analytics', label: 'Analytics', icon: BarChart3, phase: 11 },
  { key: 'approvals', label: 'Approvals', icon: ShieldCheck, href: '/approvals' },
  { key: 'settings', label: 'Settings', icon: Settings, href: '/settings' },
];
