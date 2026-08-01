// middleware/auth.js
// Simple session-based route guard. role is optional:
//   requireAuth()          -> any logged-in session (admin or ar)
//   requireAuth('admin')   -> admin sessions only
function requireAuth(role) {
  return (req, res, next) => {
    if (!req.session || !req.session.role) {
      return res.status(401).json({ error: 'Not authenticated.' });
    }
    if (role && req.session.role !== role) {
      return res.status(403).json({ error: 'Not allowed for this account type.' });
    }
    next();
  };
}

module.exports = { requireAuth };
