// Konfigurasi proyek Firebase "kuis-live-umsida".
// Nilai apiKey di sini memang bersifat publik; keamanan data diatur oleh database.rules.json
// yang sudah dipasang di Firebase Console (Realtime Database > Rules).
export const firebaseConfig = {
  apiKey: "AIzaSyBEBlbrs55Qex1pVn8N9kG4y85KVnLR4fU",
  authDomain: "kuis-live-umsida.firebaseapp.com",
  databaseURL: "https://kuis-live-umsida-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "kuis-live-umsida",
  storageBucket: "kuis-live-umsida.firebasestorage.app",
  messagingSenderId: "34212323131",
  appId: "1:34212323131:web:47cb1a629a79c43a79a11e"
};

// Firebase App Check (reCAPTCHA Enterprise, kunci situs publik untuk tanzilmultazam.github.io).
// Saat ini mode pantau: Realtime Database belum mewajibkan token (Console > App Check > APIs).
export const appCheckSiteKey = "6LfajU4uAAAAAFibx8SpNtlfoTwLSpE3UzIHsuYm";
export const appCheckHosts = ["tanzilmultazam.github.io"];
