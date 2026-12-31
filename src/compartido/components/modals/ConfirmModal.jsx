import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Modal de confirmación genérico.
 *
 * Props:
 *  title            – Título del modal
 *  description      – Texto principal (acepta JSX)
 *  subdescription   – Texto secundario, gris pequeño (opcional)
 *  icon             – Elemento SVG a mostrar (opcional)
 *  iconStyle        – Style override para el contenedor del ícono (opcional)
 *  confirmLabel     – Texto del botón de confirmar
 *  loadingLabel     – Texto del botón cuando loading=true
 *  confirmClassName – Clase CSS del botón confirmar (default: 'del-btn-confirm')
 *  confirmStyle     – Style override del botón confirmar (opcional)
 *  cancelLabel      – Texto del botón cancelar (default: 'Cancelar')
 *  hideCancel       – Oculta el botón cancelar. Para modales que AVISAN en vez
 *                     de preguntar: si no hay decisión que tomar, ofrecer
 *                     "Cancelar" es mentir sobre lo que ya pasó.
 *  onConfirm        – Callback al confirmar
 *  onCancel         – Callback al cancelar / click fuera
 *  confirmDisabled  – Apaga solo el botón de confirmar (falta un dato en `description`)
 *  loading          – Deshabilita botones y muestra loadingLabel
 *  error            – Mensaje de error (string)
 *  onFallback       – Si hay error Y este prop existe, muestra acción alternativa
 *  fallbackLabel    – Texto del botón alternativo
 *  fallbackLoadingLabel – Texto cuando loading en fallback
 *  fallbackDescription  – Descripción extra dentro del área de error (acepta JSX)
 *  passwordPrompt   – Si viene, pide la contraseña del usuario antes de confirmar
 *                     y la pasa a onConfirm(password). Confirmar queda deshabilitado
 *                     mientras esté vacía. Para acciones que se revierten sin
 *                     testigo (revertir un pago) y necesitan fricción + rastro.
 */
function ConfirmModal({
  title,
  description,
  subdescription,
  icon,
  iconStyle,
  confirmLabel = 'Confirmar',
  loadingLabel = 'Procesando...',
  confirmClassName,
  confirmStyle,
  cancelLabel = 'Cancelar',
  hideCancel = false,
  onConfirm,
  onCancel,
  confirmDisabled = false,
  loading = false,
  error,
  onFallback,
  fallbackLabel,
  fallbackLoadingLabel = 'Procesando...',
  fallbackDescription,
  passwordPrompt,
}) {
  const [password, setPassword] = useState('');
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape' && !loading) onCancel(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [loading, onCancel]);

  // 27-nov: al body. Un ancestro con `transform` (las animaciones anim-fade-up con fill `both`)
  // vuelve `position: fixed` relativo a ESE ancestro: el velo cubría solo la tarjeta, no la pantalla.
  return createPortal(
    <div className="edit-overlay" onClick={e => e.target === e.currentTarget && onCancel()}>
      <div className="del-modal">
        {icon && (
          <div className="del-modal-icon" style={iconStyle}>
            {icon}
          </div>
        )}
        <h3>{title}</h3>
        <p>{description}</p>
        {subdescription && <p className="del-modal-sub">{subdescription}</p>}

        {passwordPrompt && (
          <input
            type="password"
            autoFocus
            value={password}
            onChange={e => setPassword(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && password && !loading) onConfirm(password); }}
            placeholder={passwordPrompt}
            disabled={loading}
            style={{ width: '100%', padding: '10px 14px', marginTop: 8, borderRadius: 12,
                     border: '1px solid var(--tv-line, #e2ddd4)', boxSizing: 'border-box' }}
          />
        )}

        {error && (
          <div className="del-modal-error">
            {onFallback ? (
              <>
                <p>{fallbackDescription}</p>
                <div className="del-modal-actions">
                  <button className="del-btn-cancel" onClick={onCancel} disabled={loading}>
                    {cancelLabel}
                  </button>
                  <button className="del-btn-disable" onClick={onFallback} disabled={loading}>
                    {loading ? fallbackLoadingLabel : fallbackLabel}
                  </button>
                </div>
              </>
            ) : (
              <p>{error}</p>
            )}
          </div>
        )}

        {(!error || passwordPrompt) && (
          <div className="del-modal-actions">
            {!hideCancel && (
              <button className="del-btn-cancel" onClick={onCancel} disabled={loading}>
                {cancelLabel}
              </button>
            )}
            <button
              className={confirmClassName || 'del-btn-confirm'}
              style={confirmStyle}
              onClick={() => onConfirm(passwordPrompt ? password : undefined)}
              disabled={loading || confirmDisabled || (!!passwordPrompt && !password)}
            >
              {loading ? loadingLabel : confirmLabel}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export default ConfirmModal;
