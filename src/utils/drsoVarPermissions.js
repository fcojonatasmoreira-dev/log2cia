import { ehPostoOficial } from "./hierarquiaPolicial.js";

const roleNormalizada = (usuario) => String(usuario?.role || "").trim().toLowerCase();

/**
 * Totais de oficiais são visíveis conforme a identidade e o modo efetivo da
 * sessão, nunca por um modo solicitado pelo cliente.
 */
export function podeVerTotaisOficiaisVar(usuario) {
  if (!usuario) return false;
  const role = roleNormalizada(usuario);
  const modoPolicial = usuario.modo_acesso === "policial";
  if (modoPolicial) return ehPostoOficial(usuario.posto_graduacao);
  return role === "master"
    || usuario.is_master === true
    || role === "p1"
    || role === "p1_escalante_servico_ordinario"
    || ehPostoOficial(usuario.posto_graduacao);
}
