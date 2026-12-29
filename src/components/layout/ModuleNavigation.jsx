import { useState } from "react";
import {
  Archive, ArrowLeftRight, BookOpen, CalendarCheck, CalendarDays,
  Car, ChartNoAxesColumnIncreasing, Clock3, FileText, HeartPulse, LayoutDashboard,
  MapPinned, Package, UsersRound, ChevronDown, ChevronUp,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { modulosDashboard } from "../../utils/dashboardAccess";

const ICONES = {
  dashboard: ChartNoAxesColumnIncreasing,
  book: BookOpen,
  map: MapPinned,
  calendar: CalendarDays,
  clock: Clock3,
  swap: ArrowLeftRight,
  inventory: Package,
  car: Car,
  carCheck: Car,
  users: UsersRound,
  file: FileText,
  health: HeartPulse,
  event: CalendarCheck,
  archive: Archive,
};
const CORES_ICONES = {
  blue: "text-blue-600",
  purple: "text-purple-600",
  green: "text-green-600",
  orange: "text-orange-600",
  cyan: "text-cyan-600",
  pink: "text-pink-600",
  amber: "text-amber-500",
  sky: "text-sky-600",
};
const CHAVE_PREFERENCIA = "log2cia_module_navigation_expanded";

export default function ModuleNavigation({ usuario }) {
  const navigate = useNavigate();
  const location = useLocation();
  const modulos = modulosDashboard(usuario || {});
  const [expandida, setExpandida] = useState(() => {
    try { return localStorage.getItem(CHAVE_PREFERENCIA) !== "false"; } catch { return true; }
  });
  const alternar = () => setExpandida((anterior) => {
    const proxima = !anterior;
    try { localStorage.setItem(CHAVE_PREFERENCIA, String(proxima)); } catch { /* A navegação permanece funcional sem armazenamento local. */ }
    return proxima;
  });
  const atual = modulos.find((modulo) => location.pathname === modulo.caminho || (modulo.caminho !== "/" && location.pathname.startsWith(`${modulo.caminho}/`)));

  return (
    <section aria-labelledby="modulos-heading" className="theme-surface rounded-2xl border border-blue-100 bg-gradient-to-br from-white to-[#f3f7ff] p-4 shadow-[0_8px_22px_#163b7210] sm:p-5">
      <button type="button" onClick={alternar} aria-expanded={expandida} aria-controls="modulos-navegacao" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        <span className="flex min-w-0 items-center gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center text-blue-500"><LayoutDashboard aria-hidden="true" className="h-6 w-6" /></span><span className="min-w-0"><span id="modulos-heading" className="block text-lg font-extrabold tracking-tight text-[#101a43] sm:text-xl">Módulos do Sistema</span><span className="block truncate text-xs text-slate-600">{expandida ? "Acesse os principais módulos operacionais do Log2CIA." : `Módulo atual: ${atual?.titulo || "Início"}`}</span></span></span>
        {expandida ? <ChevronUp aria-hidden="true" className="h-5 w-5 shrink-0 text-slate-500" /> : <ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0 text-slate-500" />}
      </button>
      <nav id="modulos-navegacao" hidden={!expandida} aria-label="Módulos do Sistema" className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        {modulos.map((modulo) => {
          const Icone = ICONES[modulo.icone] || LayoutDashboard;
          const ativo = location.pathname === modulo.caminho || (modulo.caminho !== "/" && location.pathname.startsWith(`${modulo.caminho}/`));
          return <button key={modulo.caminho} onClick={() => { navigate(modulo.caminho); setExpandida(false); try { localStorage.setItem(CHAVE_PREFERENCIA, "false"); } catch { /* Navegação sem persistência local. */ } }} aria-current={ativo ? "page" : undefined} className={`module-card modulo-${modulo.cor} ${ativo ? "module-card--active" : ""} group flex min-h-[64px] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md active:scale-[.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 sm:gap-3 sm:px-3.5 ${ativo ? "border-blue-600 bg-gradient-to-r from-sky-500 to-blue-700 text-white shadow-md shadow-blue-700/20" : "theme-module border-blue-100 bg-white text-[#111a40] hover:border-blue-300"}`}><Icone className={`h-5 w-5 shrink-0 sm:h-6 sm:w-6 ${ativo ? "text-white" : CORES_ICONES[modulo.cor] || "text-blue-600"}`} /><span className="min-w-0"><span className="block text-[11px] font-extrabold leading-tight sm:text-xs">{modulo.titulo}</span><span className={`mt-1 hidden text-[9px] leading-tight sm:block ${ativo ? "text-blue-50" : "text-slate-500"}`}>{modulo.descricao}</span></span></button>;
        })}
      </nav>
    </section>
  );
}
