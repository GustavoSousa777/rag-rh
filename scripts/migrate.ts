import "./ambiente";
import postgres from "postgres";
import { migrar } from "@/lib/db/migrate";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL ausente");
const sql = postgres(url, { max: 1, connect_timeout: 5 });
try {
  await migrar(sql);
  console.log("Migração concluída.");
} finally {
  await sql.end({ timeout: 5 });
}
