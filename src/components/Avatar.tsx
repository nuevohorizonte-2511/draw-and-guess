import { getAvatar } from "../../shared/avatars";

interface AvatarProps {
  avatarId: string;
  size?: "sm" | "md" | "lg";
  dimmed?: boolean;
}

export function Avatar({ avatarId, size = "md", dimmed = false }: AvatarProps) {
  const avatar = getAvatar(avatarId);

  return (
    <span
      className={`avatar avatar--${size}${dimmed ? " avatar--dimmed" : ""}`}
      style={{ backgroundColor: avatar.color }}
      role="img"
      aria-label={`Avatar ${avatar.label}`}
      title={avatar.label}
    >
      <span aria-hidden="true">{avatar.emoji}</span>
    </span>
  );
}
