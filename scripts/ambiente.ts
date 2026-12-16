import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

// O processo já pode ter credenciais injetadas pelo CI ou Docker.
// loadEnvFile preserva esses valores e os arquivos mais específicos são lidos primeiro.
const ambiente = process.env.NODE_ENV ?? "development";
for (const arquivo of [
  `.env.${ambiente}.local`,
  ...(ambiente === "test" ? [] : [".env.local"]),
  `.env.${ambiente}`,
  ".env",
]) {
  if (existsSync(arquivo)) loadEnvFile(arquivo);
}
