/**
 * main.jsx
 * Punto de entrada principal de la aplicación React.
 * Inicializa el árbol de renderizado e inyecta los estilos globales (index.css).
 * El backend se llama desde los servicios (`FrappeBase`), sin SDK.
 */
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './app/App.jsx'
import './index.css'
import './compartido/styles/global.css'  // tokens + estilos compartidos: siempre disponibles

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {/* Auth por cookie de sesión (login propio). NUNCA volver a tokenParams
        con VITE_API_KEY/SECRET: todo lo VITE_ se hornea en el bundle público
        y las llaves quedan descargables por cualquier navegador de la LAN. */}
    <App />
  </React.StrictMode>,
)
