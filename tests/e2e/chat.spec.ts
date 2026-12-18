import { expect, test, type Page } from "@playwright/test";

const fonte = { id: "fixture", documento: "manual", versao: "fixture-v1", secao: "2.2", titulo: "Plano de Saúde", pagina: 4, paginaFinal: 4 };

function stream(texto: string, messageId = "fixture") {
  return [
    { type: "start", messageId }, { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: texto }, { type: "text-end", id: "t" },
    { type: "data-fontes", data: [fonte] }, { type: "finish", finishReason: "stop" },
  ].map((p) => `data: ${JSON.stringify(p)}\n\n`).join("") + "data: [DONE]\n\n";
}

async function enviar(page: Page, texto: string) {
  const campo = page.getByRole("textbox", { name: "Sua pergunta" });
  await campo.fill(texto);
  await campo.press("Enter");
}

test("envia, exibe a fonte, acompanha e regenera sem duplicar perguntas", async ({ page }) => {
  let chamadas = 0;
  await page.route("**/api/chat", async (route) => {
    chamadas++;
    const { messages } = route.request().postDataJSON();
    if (chamadas > 1) expect(messages.filter((m: { role: string }) => m.role === "assistant").every((m: { parts: unknown[] }) => m.parts.length === 0)).toBe(true);
    await route.fulfill({
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      body: stream(chamadas === 1 ? "O plano possui coparticipação [F1]." : "A coparticipação é de 20% [F1].", `fixture-${chamadas}`),
    });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Como posso ajudar com o RH hoje?" })).toBeVisible();
  await enviar(page, "Como funciona o plano?");
  await expect(page.getByText("O plano possui coparticipação", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Fontes no manual")).toContainText("Plano de Saúde");
  await enviar(page, "E a porcentagem?");
  await expect(page.getByText("A coparticipação é de 20%", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Gerar de novo" }).click();
  await expect.poll(() => chamadas).toBe(3);
  await expect(page.getByText("E a porcentagem?", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Nova conversa" }).click();
  await expect(page.getByRole("heading")).toBeVisible();
});

test("apresenta espera no 429 e permite recuperar uma falha de rede", async ({ page }) => {
  let chamadas = 0;
  await page.route("**/api/chat", async (route) => {
    chamadas++;
    if (chamadas === 1) return route.fulfill({
      status: 429, headers: { "retry-after": "1" },
      json: { error: { message: "Muitas requisições." } },
    });
    if (chamadas === 2) return route.abort("failed");
    return route.fulfill({ contentType: "text/event-stream", body: stream("Consulta recuperada.") });
  });
  await page.goto("/");
  await enviar(page, "Qual é o valor mensal?");
  const erro = page.getByRole("log", { name: "Conversa" }).getByRole("alert");
  await expect(erro).toContainText("Muitas requisições.");
  const repetir = page.getByRole("button", { name: "Tentar de novo" });
  await expect(repetir).toBeEnabled({ timeout: 5000 });
  await repetir.click();
  await expect(erro).toContainText("conexão");
  await repetir.click();
  await expect(page.getByText("Consulta recuperada.")).toBeVisible();
  await expect(page.getByText("Qual é o valor mensal?", { exact: true })).toHaveCount(1);
});

test("cancela, inicia nova conversa e preserva a interface em viewport móvel", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let concluir: () => void = () => {};
  const espera = new Promise<void>((resolve) => { concluir = resolve; });
  await page.route("**/api/chat", async (route) => { await espera; await route.abort().catch(() => {}); });
  await page.goto("/");
  await enviar(page, "Quero consultar o manual");
  await page.getByRole("button", { name: "Parar resposta" }).click();
  await expect(page.getByRole("button", { name: "Enviar pergunta" })).toBeVisible();
  await page.getByRole("button", { name: "Abrir menu" }).click();
  await expect(page.getByRole("navigation", { name: "Perguntas frequentes" })).toBeVisible();
  await page.getByRole("button", { name: "Nova conversa" }).click();
  concluir();
  await expect(page.getByRole("heading")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await expect(page.getByRole("textbox", { name: "Sua pergunta" })).toBeFocused();
});
