import React from "react";
import { motion } from "framer-motion";
import { AlertTriangle, Cloud, Loader2, RefreshCw } from "lucide-react";

export interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  elevated?: boolean;
  onClick?: () => void;
  title?: string;
  subtitle?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  className = "",
  elevated = false,
  onClick,
  title,
  subtitle,
  icon,
  action,
}) => {
  const hasHeader = Boolean(title || subtitle || icon || action);
  const interactive = typeof onClick === "function";
  const hasCustomPadding =
    /(?:^|\s)p-\S+/.test(className) ||
    (/(?:^|\s)px-\S+/.test(className) && /(?:^|\s)py-\S+/.test(className));

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!interactive) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClick();
    }
  };

  return (
    <div
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      className={[
        elevated ? "glass-card-elevated" : "glass-card",
        "relative overflow-hidden text-white/95 transition-all duration-200",
        hasCustomPadding ? "" : "p-4",
        interactive
          ? "cursor-pointer hover:border-white/30 hover:bg-white/[0.16] active:scale-[0.995] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70"
          : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {hasHeader && (
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {icon && (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white/[0.12] text-white/80">
                {icon}
              </span>
            )}
            <div className="min-w-0">
              {title && (
                <h3 className="truncate text-[13px] font-semibold tracking-tight text-white/92">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="truncate text-[11px] leading-snug text-white/60">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </div>
  );
};

export interface GlassButtonProps {
  children: React.ReactNode;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  variant?: "default" | "primary" | "danger" | "ghost";
  size?: "sm" | "md";
  disabled?: boolean;
  loading?: boolean;
  title?: string;
  className?: string;
  type?: "button" | "submit" | "reset";
}

const BUTTON_VARIANT_STYLES: Record<NonNullable<GlassButtonProps["variant"]>, string> = {
  default:
    "bg-white/[0.13] hover:bg-white/[0.21] active:bg-white/[0.1] border border-white/[0.18] text-white/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]",
  primary:
    "bg-gradient-to-b from-sky-400/90 to-blue-500/90 hover:from-sky-300/95 hover:to-blue-400/95 active:from-sky-500/90 active:to-blue-600/90 border border-sky-200/40 text-white font-semibold shadow-[0_6px_18px_rgba(14,165,233,0.34),inset_0_1px_0_rgba(255,255,255,0.36)]",
  danger:
    "bg-rose-500/25 hover:bg-rose-500/38 active:bg-rose-500/20 border border-rose-300/35 text-rose-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]",
  ghost:
    "bg-transparent hover:bg-white/[0.12] active:bg-white/[0.07] border border-transparent text-white/80 hover:text-white",
};

const BUTTON_SIZE_STYLES: Record<NonNullable<GlassButtonProps["size"]>, string> = {
  sm: "h-8 px-3 text-xs rounded-xl gap-1.5",
  md: "h-9 px-4 text-[13px] rounded-xl gap-2",
};

export const GlassButton: React.FC<GlassButtonProps> = ({
  children,
  onClick,
  variant = "default",
  size = "md",
  disabled = false,
  loading = false,
  title,
  className = "",
  type = "button",
}) => {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      title={title}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      onClick={onClick}
      className={[
        "inline-flex select-none items-center justify-center font-medium backdrop-blur-md transition-all duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75",
        BUTTON_VARIANT_STYLES[variant],
        BUTTON_SIZE_STYLES[size],
        isDisabled
          ? "cursor-not-allowed opacity-50"
          : "cursor-pointer active:scale-[0.98]",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
};

export interface GlassToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
}

export const GlassToggle: React.FC<GlassToggleProps> = ({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}) => {
  const handleToggle = () => {
    if (disabled) return;
    onChange(!checked);
  };

  const switchControl = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ?? "Toggle"}
      disabled={disabled}
      onClick={handleToggle}
      className={[
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/75",
        checked
          ? "border-emerald-300/45 bg-emerald-500/90 shadow-[0_0_14px_rgba(52,211,153,0.34),inset_0_1px_1px_rgba(255,255,255,0.28)]"
          : "border-white/[0.18] bg-white/[0.16] shadow-[inset_0_1px_3px_rgba(0,0,0,0.28)]",
        disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer",
      ].join(" ")}
    >
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{ x: checked ? 21 : 2 }}
        transition={{ type: "spring", stiffness: 520, damping: 32, mass: 0.7 }}
        className="pointer-events-none block h-[19px] w-[19px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.36)]"
      />
    </button>
  );

  if (!label && !description) {
    return switchControl;
  }

  return (
    <div
      className={[
        "flex items-center justify-between gap-4",
        disabled ? "opacity-60" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div
        onClick={handleToggle}
        className={disabled ? "min-w-0 select-none" : "min-w-0 cursor-pointer select-none"}
      >
        {label && (
          <div className="text-[13px] font-medium leading-snug text-white/95">
            {label}
          </div>
        )}
        {description && (
          <div className="mt-0.5 text-[11px] leading-relaxed text-white/60">
            {description}
          </div>
        )}
      </div>
      {switchControl}
    </div>
  );
};

export interface GlassBadgeProps {
  children: React.ReactNode;
  tone?: "default" | "info" | "success" | "warning" | "danger";
  className?: string;
}

const BADGE_TONE_STYLES: Record<NonNullable<GlassBadgeProps["tone"]>, string> = {
  default: "bg-white/[0.13] border-white/[0.18] text-white/90",
  info: "bg-sky-400/20 border-sky-300/35 text-sky-100",
  success: "bg-emerald-400/20 border-emerald-300/35 text-emerald-100",
  warning: "bg-amber-400/22 border-amber-300/40 text-amber-100",
  danger: "bg-rose-500/24 border-rose-400/40 text-rose-100",
};

export const GlassBadge: React.FC<GlassBadgeProps> = ({
  children,
  tone = "default",
  className = "",
}) => {
  return (
    <span
      className={[
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-tight backdrop-blur-md",
        BADGE_TONE_STYLES[tone],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </span>
  );
};

export interface LoadingStateProps {
  message?: string;
  compact?: boolean;
}

export const LoadingState: React.FC<LoadingStateProps> = ({
  message = "正在加载天气数据...",
  compact = false,
}) => {
  if (compact) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-center gap-2.5 px-3 py-4 text-xs text-white/75"
      >
        <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
          <span className="absolute inset-0 rounded-full border-2 border-white/15" />
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-transparent border-t-sky-300 border-r-white/75" />
        </span>
        <span className="truncate">{message}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="glass-card flex flex-col items-center justify-center gap-3.5 px-6 py-10 text-center"
    >
      <div className="relative flex h-11 w-11 items-center justify-center">
        <div className="absolute inset-0 rounded-full bg-sky-400/15 blur-md" />
        <div className="absolute inset-0 rounded-full border-2 border-white/15" />
        <div className="h-11 w-11 animate-spin rounded-full border-2 border-transparent border-t-sky-300 border-r-white/80" />
      </div>
      <p className="text-[13px] font-medium text-white/80">{message}</p>
    </div>
  );
};

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  compact?: boolean;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = "数据加载失败",
  message,
  onRetry,
  compact = false,
}) => {
  if (compact) {
    return (
      <div
        role="alert"
        className="glass-card flex items-center justify-between gap-3 border-rose-300/25 bg-rose-500/12 px-3.5 py-2.5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-400/20 text-rose-200">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-white/95">{title}</div>
            <div className="truncate text-[11px] text-white/70">{message}</div>
          </div>
        </div>
        {onRetry && (
          <GlassButton size="sm" variant="default" onClick={onRetry}>
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            重试
          </GlassButton>
        )}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="glass-card flex flex-col items-center justify-center gap-3 border-rose-300/25 bg-rose-500/10 px-6 py-8 text-center"
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-rose-300/30 bg-rose-400/20 text-rose-100 shadow-[0_8px_24px_rgba(244,63,94,0.2)]">
        <AlertTriangle className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="max-w-sm space-y-1">
        <h4 className="text-sm font-semibold text-white/95">{title}</h4>
        <p className="text-xs leading-relaxed text-white/70">{message}</p>
      </div>
      {onRetry && (
        <div className="pt-1">
          <GlassButton size="sm" variant="default" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            重新加载
          </GlassButton>
        </div>
      )}
    </div>
  );
};

export interface EmptyStateProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  action,
}) => {
  return (
    <div className="glass-card flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.16] bg-white/[0.1] text-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]">
        <Cloud className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="max-w-sm space-y-1">
        <h4 className="text-sm font-semibold text-white/92">{title}</h4>
        {description && (
          <p className="text-xs leading-relaxed text-white/60">{description}</p>
        )}
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
};
