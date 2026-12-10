// Bootstrap an empty installation without shipping sample users or a default password.
const readline = require("node:readline/promises");
const bcrypt = require("bcrypt");
const pool = require("../src/config/database");
const { ensureMlTables } = require("../src/config/initMlTables");

async function hiddenPassword() {
  if (!process.stdin.isTTY) throw new Error("Run admin:create in an interactive terminal.");
  process.stdout.write("Password (at least 12 characters): ");
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let password = "";
    const finish = () => { process.stdin.off("data", listener); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write("\n"); };
    const listener = data => {
      for (const char of data) {
        if (char === "\u0003") { finish(); reject(new Error("Cancelled")); return; }
        if (char === "\r" || char === "\n") { finish(); resolve(password); return; }
        if (char === "\u007f" || char === "\b") password = password.slice(0, -1);
        else if (char >= " ") password += char;
      }
    };
    process.stdin.on("data", listener);
  });
}
(async () => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const name = (await rl.question("Administrator name: ")).trim();
  const email = (await rl.question("Administrator email: ")).trim().toLowerCase();
  rl.close();
  const password = await hiddenPassword();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12) throw new Error("A name, valid email and password of at least 12 characters are required.");
  await ensureMlTables();
  const existing = await pool.query("SELECT id FROM users WHERE role='ADMIN' AND is_active=TRUE LIMIT 1");
  if (existing.rowCount) throw new Error("An active administrator already exists. Use User Management to add another user.");
  await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'ADMIN')", [name, email, await bcrypt.hash(password, 12)]);
  console.log("Administrator created. Sign in using the supplied email and password.");
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
