import { useEffect, useState, type FormEvent } from "react";

import { normalizeRoomCode } from "../../shared/room-code";
import type { AvatarDefinition } from "../../shared/avatars";
import { Avatar } from "../components/Avatar";
import { ProfileForm } from "../features/profile/ProfileForm";
import { useSession } from "../features/profile/useSession";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";

export function HomePage() {
  const { session, save } = useSession();
  const [avatars, setAvatars] = useState<AvatarDefinition[]>([]);
  const [avatarsError, setAvatarsError] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const catalog = await api.getAvatars();
        if (!cancelled) setAvatars(catalog);
      } catch {
        if (!cancelled) setAvatarsError("No se pudo cargar el catálogo de avatares.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCreateRoom() {
    setError(null);
    setCreating(true);
    try {
      const room = await api.createRoom();
      navigate(`/sala/${room.code}`);
    } catch (createError) {
      setError(
        createError instanceof ApiError
          ? createError.message
          : "No se pudo crear la sala. Inténtalo de nuevo.",
      );
    } finally {
      setCreating(false);
    }
  }

  function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const code = normalizeRoomCode(joinCode);
    if (code === null) {
      setError("El código tiene 6 caracteres y solo usa letras y números.");
      return;
    }

    navigate(`/sala/${code}`);
  }

  return (
    <main className="page">
      <header className="hero">
        <p className="eyebrow">Dibujo y adivinanza entre amigos</p>
        <h1>
          Draw <span aria-hidden="true">&amp;</span> Guess
        </h1>
        <p className="hero__lead">
          Crea una sala privada, comparte el código y reúne a tu grupo. Sin registro, sin
          instalaciones.
        </p>
      </header>

      {session.status === "loading" && (
        <section className="panel" aria-busy="true">
          <p>Cargando tu perfil…</p>
        </section>
      )}

      {session.status === "anonymous" && (
        <section className="panel" aria-labelledby="profile-title">
          <h2 id="profile-title">Primero, tu perfil de invitado</h2>
          <p className="hint">
            Tu perfil se guarda en este navegador. Si borras los datos, empezarás de cero.
          </p>
          {avatarsError !== null ? (
            <p className="alert alert--error" role="alert">
              {avatarsError}
            </p>
          ) : avatars.length === 0 ? (
            <p>Cargando avatares…</p>
          ) : (
            <ProfileForm avatars={avatars} submitLabel="Entrar" onSubmit={save} />
          )}
        </section>
      )}

      {session.status === "authenticated" && (
        <>
          <section className="panel panel--profile" aria-labelledby="welcome-title">
            <div className="profile-summary">
              <Avatar avatarId={session.player.avatarId} size="lg" />
              <div>
                <p className="eyebrow">Tu perfil</p>
                <h2 id="welcome-title">Hola, {session.player.displayName}</h2>
              </div>
              <button
                type="button"
                className="button--ghost"
                onClick={() => setEditingProfile((value) => !value)}
              >
                {editingProfile ? "Cancelar" : "Cambiar perfil"}
              </button>
            </div>

            {editingProfile && avatars.length > 0 && (
              <ProfileForm
                avatars={avatars}
                initialName={session.player.displayName}
                initialAvatarId={session.player.avatarId}
                submitLabel="Guardar cambios"
                onSubmit={async (name, avatarId) => {
                  const player = await save(name, avatarId);
                  setEditingProfile(false);
                  return player;
                }}
              />
            )}
          </section>

          <section className="panel" aria-labelledby="create-title">
            <h2 id="create-title">Crear una sala</h2>
            <p className="hint">
              Serás el anfitrión. Podrás expulsar jugadores y, cuando la partida exista, iniciarla.
            </p>
            <button type="button" onClick={handleCreateRoom} disabled={creating}>
              {creating ? "Creando…" : "Crear sala privada"}
            </button>
          </section>

          <section className="panel" aria-labelledby="join-title">
            <h2 id="join-title">Unirse con un código</h2>
            <form className="join-form" onSubmit={handleJoin}>
              <label htmlFor="room-code" className="visually-hidden">
                Código de sala
              </label>
              <input
                id="room-code"
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                placeholder="ABC234"
                maxLength={6}
                autoComplete="off"
                spellCheck={false}
                inputMode="text"
                className="code-input"
              />
              <button type="submit">Entrar</button>
            </form>
            <p className="hint">El código aparece en el lobby de la sala y en su enlace.</p>
          </section>

          {error !== null && (
            <p className="alert alert--error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </main>
  );
}
