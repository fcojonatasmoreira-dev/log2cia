function roleDoUsuario(usuario) {
  return String(usuario?.role || "").trim().toLowerCase();
}

export function ehPerfilMaster(usuario) {
  return usuario?.is_master === true || roleDoUsuario(usuario) === "master";
}

export function podeAcessarGestaoEfetivo(usuario) {
  return ehPerfilMaster(usuario)
    || ["p1", "p4", "armeiro", "oficial"].includes(roleDoUsuario(usuario));
}

export function podeCadastrarPolicial(usuario) {
  return ehPerfilMaster(usuario) || ["p1", "p4"].includes(roleDoUsuario(usuario));
}

export function podeEditarCadastroPolicial(usuario, policialAlvo) {
  if (ehPerfilMaster(usuario)) return true;
  const role = roleDoUsuario(usuario);
  if (role === "p1") return true;
  return role === "p4"
    && !["master", "p4"].includes(String(policialAlvo?.role || "policial").trim().toLowerCase());
}

export function podeExcluirPolicial(usuario) {
  return ehPerfilMaster(usuario);
}
