import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { Env } from "@/lib/env";

const segredoLocal = randomBytes(32);
const cookieNome = "rag_sessao";
const duracao = 86_400;

export function ipConfiavel(req: Request, confiarCaddy: boolean): string {
  const ip = confiarCaddy ? req.headers.get("x-rag-client-ip") ?? "" : "";
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) === 6 && !ip.includes("%")) {
    const canonico = new URL(`http://[${ip}]`).hostname.slice(1, -1);
    const ipv4 = /^::ffff:([\da-f]+):([\da-f]+)$/.exec(canonico);
    if (ipv4) return ipv4.slice(1).flatMap((n) => {
      const valor = Number.parseInt(n, 16);
      return [valor >> 8, valor & 255];
    }).join(".");
    const [prefixo, sufixo] = canonico.split("::");
    const inicio = prefixo ? prefixo.split(":") : [];
    const fim = sufixo ? sufixo.split(":") : [];
    const grupos = sufixo === undefined ? inicio : [...inicio, ...Array<string>(8 - inicio.length - fim.length).fill("0"), ...fim];
    return `${grupos.slice(0, 4).join(":")}::/64`;
  }
  return "desconhecido";
}

export function identidadeDe(req: Request, env: Env, agora = Date.now()) {
  const assinar = (valor: string) => createHmac("sha256", env.SESSION_SECRET ?? segredoLocal).update(valor).digest("base64url");
  const ip = assinar(`ip:${ipConfiavel(req, env.TRUST_CADDY === "true")}`);
  const valor = req.headers.get("cookie")?.split(";").map((p) => p.trim()).find((p) => p.startsWith(`${cookieNome}=`))?.slice(cookieNome.length + 1);
  const partes = /^([\w-]{22})\.(\d{10})\.([\w-]{43})$/.exec(valor ?? "");
  const segundos = Math.floor(agora / 1000);
  if (partes && Number(partes[2]) > segundos &&
    timingSafeEqual(Buffer.from(partes[3]), Buffer.from(assinar(`sessao:${partes[1]}.${partes[2]}`)))) {
    return { ip, id: assinar(`id:${partes[1]}`), cookie: undefined };
  }
  const id = randomBytes(16).toString("base64url");
  const token = `${id}.${segundos + duracao}`;
  const seguro = (env.APP_ORIGIN ?? req.url).startsWith("https:") ? "; Secure" : "";
  return { ip, id: assinar(`id:${id}`), cookie: `${cookieNome}=${token}.${assinar(`sessao:${token}`)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${duracao}${seguro}` };
}

export function origemPermitida(req: Request, origem?: string) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const enviada = req.headers.get("origin");
  return enviada === null || enviada === (origem ?? new URL(req.url).origin);
}
