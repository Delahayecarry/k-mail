// 每项授权只对应一个方法和路径。全选也只保存当时勾选的项，不自动授权将来新增的接口。
export const API_KEY_ROUTES = {
  'account:query':    { group: 'mail',    method: 'GET',    path: '/account/list' },
  'email:query':      { group: 'mail',    method: 'GET',    path: '/email/list' },
  'email:send':       { group: 'mail',    method: 'POST',   path: '/email/send' },
  'account:add':      { group: 'mail',    method: 'POST',   path: '/account/add' },
  'account:delete':   { group: 'mail',    method: 'DELETE', path: '/account/delete' },
  'email:delete':     { group: 'mail',    method: 'DELETE', path: '/email/delete' },
  'my:query':         { group: 'mail',    method: 'GET',    path: '/my/loginUserInfo' },
  'user:query':       { group: 'users',   method: 'GET',    path: '/user/list' },
  'user:add':         { group: 'users',   method: 'POST',   path: '/user/add' },
  'user:batch-add':   { group: 'users',   method: 'POST',   path: '/public/addUser' },
  'user:set-status':  { group: 'users',   method: 'PUT',    path: '/user/setStatus' },
  'user:delete':      { group: 'users',   method: 'DELETE', path: '/user/delete' },
  'all-email:query':  { group: 'allMail', method: 'GET',    path: '/allEmail/list' },
  'all-email:search': { group: 'allMail', method: 'POST',   path: '/public/emailList' },
  'all-email:delete': { group: 'allMail', method: 'DELETE', path: '/allEmail/delete' },
  'reg-key:query':    { group: 'invites', method: 'GET',    path: '/regKey/list' },
  'reg-key:history':  { group: 'invites', method: 'GET',    path: '/regKey/history' },
  'reg-key:add':      { group: 'invites', method: 'POST',   path: '/regKey/add' },
  'reg-key:delete':   { group: 'invites', method: 'DELETE', path: '/regKey/delete' },
} as const

export type ApiKeyScope = keyof typeof API_KEY_ROUTES
export type ApiKeyGroup = (typeof API_KEY_ROUTES)[ApiKeyScope]['group']
export const API_KEY_SCOPES = Object.keys(API_KEY_ROUTES) as ApiKeyScope[]
export const API_KEY_DAYS = [7, 30, 90, 365, 0] as const
export const API_KEY_NAME_LENGTH = 40
