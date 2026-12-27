// Escopo do projeto: normalização de caminhos e checagem de sessão permitida.
import path from 'node:path';

/** Normaliza um caminho de diretório para comparação (barras "/", sem barra final, minúsculas). */
export function normalizeDir(p) {
  if (typeof p !== 'string' || !p.trim()) return '';
  let s = p.trim().replace(/\\/g, '/');
  s = path.posix.normalize(s);
  s = s.replace(/\/+$/, '');
  if (/^[a-zA-Z]:$/.test(s)) s += '/';
  return s.toLowerCase();
}

/** true se os dois caminhos apontam para o mesmo diretório (case-insensitive, ignora barra final). */
export function sameDir(a, b) {
  const na = normalizeDir(a);
  const nb = normalizeDir(b);
  return na !== '' && na === nb;
}

/** true se `child` é igual a `parent` ou está dentro dele. */
export function isInsideDir(parent, child) {
  const p = normalizeDir(parent);
  const c = normalizeDir(child);
  if (!p || !c) return false;
  if (c === p) return true;
  const prefix = p.endsWith('/') ? p : p + '/';
  return c.startsWith(prefix);
}

/** Cria o "escopo" (projeto permitido) a partir da pasta canônica. */
export function createScope(projectDir) {
  const directory = path.resolve(projectDir);
  const label = path.basename(directory.replace(/[\\/]+$/, '')) || directory;
  return {
    directory,
    label,
    /** Diretório do cliente está dentro do projeto? */
    isInside(dir) {
      return isInsideDir(directory, dir);
    },
    /**
     * Sessão permitida? Precisa pertencer ao projectID permitido E, se tiver
     * location.directory, esse diretório precisa estar dentro da pasta do projeto.
     */
    sessionAllowed(session, projectID) {
      if (!session || typeof session !== 'object') return false;
      if (typeof projectID !== 'string' || !projectID) return false;
      if (session.projectID !== projectID) return false;
      const dir = session.location?.directory;
      if (dir != null && !isInsideDir(directory, dir)) return false;
      return true;
    },
  };
}
