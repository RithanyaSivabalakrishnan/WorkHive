// Shared by every page: where the server is, who is logged in, and how to call the API.
// Load it before the page's own script:  <script src="../js/api.js"></script>

// While developing, the pages come from VS Code Live Server (port 5500 or 5501) and the API
// runs on port 3000. Anywhere else both are expected at the same address, so '' is enough.
const API_URL = ['5500', '5501'].includes(location.port)
  ? `${location.protocol}//${location.hostname}:3000`
  : '';

// Worked out from this file's own address, so it is right from every folder
const LOGIN_PAGE = new URL('../login.html', document.currentScript.src).href;

const getToken = () => localStorage.getItem('token');

function getUser() {
  try {
    return JSON.parse(localStorage.getItem('user'));
  } catch {
    return null; // damaged data counts as "nobody is logged in"
  }
}

function saveSession({ token, user }) {
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(user));
}

function signOut() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  location.href = LOGIN_PAGE;
}

// Calls the API and returns its answer: { success, data } or { success: false, error }.
// `auth: false` is for pages used before login. There, a 401 means "wrong password";
// everywhere else it means the session has ended, so go to the login page.
async function api(path, { auth = true, headers, ...options } = {}) {
  const res = await fetch(API_URL + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(auth && { Authorization: `Bearer ${getToken()}` }),
      ...headers,
    },
  });
  const data = await res.json();
  if (auth && res.status === 401) signOut();
  return data;
}
