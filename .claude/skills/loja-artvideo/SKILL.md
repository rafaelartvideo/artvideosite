---
name: loja-artvideo
description: Use ao alterar o site público e a loja da Eletrônica ArtVideo: catálogo, carrinho, checkout, frete, pagamento Mercado Pago e webhooks.
---

# Loja ArtVideo

**Antes de agir:** ler `$UNION_WORLD_VAULT/04 Módulos/Loja ArtVideo.md`.

**Código**
- Aplicação: `src/features/public-store/application/` (`store-cart.ts`, `cart-animation.ts`).
- Dados: `src/features/public-store/infrastructure/storefront.repository.ts`.
- Telas: `src/features/public-store/presentation/` (`StoreCheckoutPage.tsx`, `EmbeddedMercadoPagoPayment.tsx`, `StoreOrderTrackingPage.tsx`).
- Edge Functions: `artvideo-store-checkout`, `artvideo-store-webhook`, `artvideo-store-bricks-payment`, `artvideo-store-order-status`, `artvideo-store-shipping`, `artvideo-store-notify`.
- Documentação: `docs/artvideo-loja-checkout.md` e `docs/artvideo-loja-pagamentos.md`.

**Testes**
- Não há suíte dedicada à loja pública em `src/features/public-store/`. Lacuna registrada como débito técnico. Testes relacionados: `src/features/products/domain/product-compatible-models-regression.test.mjs`.

**Armadilhas**
- Confirmar pagamento só pelo webhook validado. Retorno de URL não confirma pagamento.
- A integração de produção fica bloqueada enquanto `integration_ready` estiver falso. Conferir no banco antes de qualquer mudança.
- Os valores são recalculados no servidor. Nunca confiar no total enviado pelo navegador.
- Segredos só nas variáveis das Edge Functions.
