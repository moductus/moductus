const MB = 1024 * 1024;

/**
 * "23 KB", "1,4 MB": o tamanho que a pessoa reconhece no Explorer. Fica fora das telas, sem CSS:
 * o alvo de soltar, a importação, o comprovante e o primeiro uso importam daqui.
 */
export function tamanhoLegivel(bytes: number): string {
  if (bytes < MB) return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
  return `${(Math.ceil((bytes / MB) * 10) / 10).toLocaleString("pt-BR")} MB`;
}
