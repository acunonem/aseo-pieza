# Aseo e insumos

PWA para organizar el aseo y las compras comunes de una pieza compartida. Sin build: HTML + JS plano, datos en Firebase Firestore, alojada en GitHub Pages.

## Cómo funciona
- **Turnos:** baño (2 pts) y pieza (1 pt), cada uno cada N días (por defecto 1 y 3). Los puntos funcionan de fondo y no se muestran. Cada turno va a quien tiene menos puntos, prefiriendo a quien no trabaja ese día. Turno no cumplido resta sus puntos. Los turnos futuros se recalculan solos cuando cambian los días de trabajo; los cambios aceptados quedan fijos.
- **Insumos:** compras divididas tipo Tricount. "Le toca comprar" = quien tiene el saldo más negativo. "Liquidar" calcula las transferencias mínimas.
- **Cuentas:** sin contraseña. Cada uno elige su nombre; el link personal (Perfil) abre la misma cuenta en otro dispositivo.

## Configurar
1. Crear proyecto en Firebase, crear Firestore y pegar estas reglas:
   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /houses/{house}/{document=**} { allow read, write: if true; }
     }
   }
   ```
2. Pegar el `firebaseConfig` de la app web en `config.js`.
3. Activar GitHub Pages (Settings → Pages → rama `main`, carpeta raíz).

Sin `config.js` la app corre en modo demo (datos solo en el dispositivo). Para probar local: `python3 -m http.server`.
