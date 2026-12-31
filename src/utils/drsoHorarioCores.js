const PALETA = Object.freeze([
  { aba: "border-blue-700 bg-blue-700 text-white", inativa: "border-blue-300 text-blue-800 hover:bg-blue-50 drso-dark:border-blue-800 drso-dark:text-blue-200 drso-dark:hover:bg-blue-950", painel: "border-blue-200 bg-blue-50/50 drso-dark:border-blue-900 drso-dark:bg-blue-950/20", nome: "bg-blue-100 text-blue-950 drso-dark:bg-blue-950 drso-dark:text-blue-100", xlsx: "1D4ED8", xlsxSuave: "DBEAFE" },
  { aba: "border-orange-700 bg-orange-600 text-white", inativa: "border-orange-300 text-orange-900 hover:bg-orange-50 drso-dark:border-orange-800 drso-dark:text-orange-200 drso-dark:hover:bg-orange-950", painel: "border-orange-200 bg-orange-50/50 drso-dark:border-orange-900 drso-dark:bg-orange-950/20", nome: "bg-orange-100 text-orange-950 drso-dark:bg-orange-950 drso-dark:text-orange-100", xlsx: "EA580C", xlsxSuave: "FFEDD5" },
  { aba: "border-emerald-700 bg-emerald-700 text-white", inativa: "border-emerald-300 text-emerald-900 hover:bg-emerald-50 drso-dark:border-emerald-800 drso-dark:text-emerald-200 drso-dark:hover:bg-emerald-950", painel: "border-emerald-200 bg-emerald-50/50 drso-dark:border-emerald-900 drso-dark:bg-emerald-950/20", nome: "bg-emerald-100 text-emerald-950 drso-dark:bg-emerald-950 drso-dark:text-emerald-100", xlsx: "059669", xlsxSuave: "D1FAE5" },
  { aba: "border-violet-700 bg-violet-700 text-white", inativa: "border-violet-300 text-violet-900 hover:bg-violet-50 drso-dark:border-violet-800 drso-dark:text-violet-200 drso-dark:hover:bg-violet-950", painel: "border-violet-200 bg-violet-50/50 drso-dark:border-violet-900 drso-dark:bg-violet-950/20", nome: "bg-violet-100 text-violet-950 drso-dark:bg-violet-950 drso-dark:text-violet-100", xlsx: "7C3AED", xlsxSuave: "EDE9FE" },
  { aba: "border-rose-700 bg-rose-700 text-white", inativa: "border-rose-300 text-rose-900 hover:bg-rose-50 drso-dark:border-rose-800 drso-dark:text-rose-200 drso-dark:hover:bg-rose-950", painel: "border-rose-200 bg-rose-50/50 drso-dark:border-rose-900 drso-dark:bg-rose-950/20", nome: "bg-rose-100 text-rose-950 drso-dark:bg-rose-950 drso-dark:text-rose-100", xlsx: "E11D48", xlsxSuave: "FFE4E6" },
  { aba: "border-cyan-700 bg-cyan-700 text-white", inativa: "border-cyan-300 text-cyan-950 hover:bg-cyan-50 drso-dark:border-cyan-800 drso-dark:text-cyan-200 drso-dark:hover:bg-cyan-950", painel: "border-cyan-200 bg-cyan-50/50 drso-dark:border-cyan-900 drso-dark:bg-cyan-950/20", nome: "bg-cyan-100 text-cyan-950 drso-dark:bg-cyan-950 drso-dark:text-cyan-100", xlsx: "0891B2", xlsxSuave: "CFFAFE" },
  { aba: "border-fuchsia-700 bg-fuchsia-700 text-white", inativa: "border-fuchsia-300 text-fuchsia-900 hover:bg-fuchsia-50 drso-dark:border-fuchsia-800 drso-dark:text-fuchsia-200 drso-dark:hover:bg-fuchsia-950", painel: "border-fuchsia-200 bg-fuchsia-50/50 drso-dark:border-fuchsia-900 drso-dark:bg-fuchsia-950/20", nome: "bg-fuchsia-100 text-fuchsia-950 drso-dark:bg-fuchsia-950 drso-dark:text-fuchsia-100", xlsx: "C026D3", xlsxSuave: "FAE8FF" },
]);

const padraoHorario = (horario) => String(horario || "").replace(/\s/g, "").replace("–", "–");

export function indiceCorHorarioDrso(horario) {
  const chave = padraoHorario(horario);
  const conhecidos = {
    "06:00–12:00": 0,
    "10:00–16:00": 1,
    "18:00–00:00": 2,
    "17:00–23:00": 3,
    "12:00–18:00": 4,
    "00:00–06:00": 5,
    "06:00–18:00": 6,
  };
  if (Object.hasOwn(conhecidos, chave)) return conhecidos[chave];
  let hash = 0;
  for (const caractere of chave) hash = (hash * 31 + caractere.charCodeAt(0)) >>> 0;
  return 3 + hash % (PALETA.length - 3);
}

export function coresHorarioDrso(horario) {
  return PALETA[indiceCorHorarioDrso(horario)] || PALETA[0];
}

export function mapearCoresHorariosDrso(horarios = []) {
  const conhecidos = new Map([
    ["06:00–12:00", 0],
    ["10:00–16:00", 1],
    ["18:00–00:00", 2],
    ["17:00–23:00", 3],
    ["12:00–18:00", 4],
    ["00:00–06:00", 5],
    ["06:00–18:00", 6],
  ]);
  const usados = new Set([...horarios].map(padraoHorario).filter((horario) => conhecidos.has(horario)).map((horario) => conhecidos.get(horario)));
  const resultado = new Map();
  for (const horario of horarios) {
    const chave = padraoHorario(horario);
    let indice = conhecidos.get(chave);
    if (indice === undefined) {
      indice = indiceCorHorarioDrso(chave);
      if (usados.has(indice)) indice = [3, 4, 5, 6, 0, 1, 2].find((i) => !usados.has(i)) ?? indice;
      usados.add(indice);
    }
    resultado.set(horario, PALETA[indice] || PALETA[0]);
  }
  return resultado;
}
