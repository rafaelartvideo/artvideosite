/** Valores em dólar do consumo de IA. Uma chamada barata custa frações de centavo:
 * com 4 casas ela aparecia como US$ 0,0000, por isso valores abaixo de um centavo ganham 6.
 */
export function formatUsd(value) {
  const amount = Number(value) || 0;
  const small = amount > 0 && amount < 0.01;
  return new Intl.NumberFormat("pt-BR", {
    style: "currency", currency: "USD",
    minimumFractionDigits: 2, maximumFractionDigits: small ? 6 : 4,
  }).format(amount);
}
