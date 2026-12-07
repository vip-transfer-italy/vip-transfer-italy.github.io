import { login } from "../actions";

export default async function Login({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  return (
    <form action={login} className="panel" style={{ maxWidth: 380, margin: "60px auto" }}>
      <h1 style={{ fontSize: "1.3rem" }}>Вход в админку</h1>
      <label htmlFor="pw">Пароль</label>
      <input id="pw" name="password" type="password" required autoFocus autoComplete="current-password" />
      {e && <p className="error">{e === "locked" ? "Слишком много попыток, подождите 15 минут" : "Неверный пароль"}</p>}
      <button className="btn block" style={{ marginTop: 14 }}>Войти</button>
    </form>
  );
}
