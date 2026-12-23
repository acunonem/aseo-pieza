// Configuración del proyecto Firebase (no es secreta: la seguridad la dan las reglas de Firestore).
export const firebaseConfig = {
  apiKey: 'AIzaSyBRU9N0AIP8t4hP2O5kG4G5E_q6mb_ghmU',
  authDomain: 'aseo-pieza.firebaseapp.com',
  projectId: 'aseo-pieza',
  storageBucket: 'aseo-pieza.firebasestorage.app',
  messagingSenderId: '109320769287',
  appId: '1:109320769287:web:3fc4a1c77c3e2b6525ffa2',
};

// Notificaciones push. La clave pública VAPID no es secreta; la privada vive solo en el Worker de Cloudflare.
// workerUrl: la dirección del Worker (ej. https://aseo-push.TU-SUBDOMINIO.workers.dev). Mientras sea null, no se ofrecen notificaciones.
export const pushConfig = {
  vapidPublicKey: 'BFNbvnwemvyE6fVBiWB77Ec7YgI0TI_udHRFhCFpGiZUtc65-_h3qYv0ut62UEKREJYcRz_mwKM-H-C1GGx2JDw',
  workerUrl: null,
};
