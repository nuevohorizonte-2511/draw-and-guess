import { HomePage } from "./pages/HomePage";
import { LobbyPage } from "./pages/LobbyPage";
import { matchRoomPath, navigate, usePathname } from "./lib/router";

export default function App() {
  const pathname = usePathname();
  const roomCode = matchRoomPath(pathname);

  if (roomCode !== null) {
    return <LobbyPage key={roomCode} code={roomCode} />;
  }

  if (pathname === "/" || pathname === "") {
    return <HomePage />;
  }

  return (
    <main className="page">
      <section className="panel" aria-labelledby="not-found-title">
        <h1 id="not-found-title">Esta página no existe</h1>
        <p className="hint">Puede que el enlace esté mal escrito o la sala ya se haya cerrado.</p>
        <button type="button" onClick={() => navigate("/")}>
          Volver al inicio
        </button>
      </section>
    </main>
  );
}
