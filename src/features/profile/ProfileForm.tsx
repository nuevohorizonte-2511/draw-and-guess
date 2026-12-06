import { useState, type FormEvent } from "react";

import type { AvatarDefinition } from "../../../shared/avatars";
import {
  DISPLAY_NAME_MAX_LENGTH,
  validateDisplayName,
} from "../../../shared/profile";
import type { PlayerProfile } from "../../lib/api";
import { Avatar } from "../../components/Avatar";

interface ProfileFormProps {
  avatars: AvatarDefinition[];
  initialName?: string;
  initialAvatarId?: string;
  submitLabel: string;
  onSubmit: (displayName: string, avatarId: string) => Promise<PlayerProfile>;
}

export function ProfileForm({
  avatars,
  initialName = "",
  initialAvatarId,
  submitLabel,
  onSubmit,
}: ProfileFormProps) {
  const [displayName, setDisplayName] = useState(initialName);
  const [avatarId, setAvatarId] = useState(initialAvatarId ?? avatars[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const name = validateDisplayName(displayName);
    if (!name.ok) {
      setError(name.message);
      return;
    }

    if (avatarId.length === 0) {
      setError("Selecciona un avatar.");
      return;
    }

    setSaving(true);
    try {
      await onSubmit(name.value, avatarId);
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : "No se pudo guardar el perfil.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="profile-form" onSubmit={handleSubmit} noValidate>
      <div className="field">
        <label htmlFor="display-name">Tu nombre</label>
        <input
          id="display-name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          autoComplete="nickname"
          autoFocus
          aria-describedby="display-name-hint"
        />
        <p className="hint" id="display-name-hint">
          Entre 2 y {DISPLAY_NAME_MAX_LENGTH} caracteres. Puede repetirse: tu identidad es interna.
        </p>
      </div>

      <fieldset className="avatar-picker">
        <legend>Elige tu avatar</legend>
        <div className="avatar-picker__grid">
          {avatars.map((avatar) => (
            <label
              key={avatar.id}
              className={`avatar-option${avatarId === avatar.id ? " avatar-option--selected" : ""}`}
            >
              <input
                type="radio"
                name="avatar"
                value={avatar.id}
                checked={avatarId === avatar.id}
                onChange={() => setAvatarId(avatar.id)}
                className="visually-hidden"
              />
              <Avatar avatarId={avatar.id} size="md" />
              <span>{avatar.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {error !== null && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}

      <button type="submit" disabled={saving || avatars.length === 0}>
        {saving ? "Guardando…" : submitLabel}
      </button>
    </form>
  );
}
