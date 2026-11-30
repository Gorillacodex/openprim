import { sql } from 'drizzle-orm'
import { authUsersCreationSql, userSessionsCreationSql, serviceTokensCreationSql } from './schema.js'

export const CREATE_AUTH_USERS = sql.raw(authUsersCreationSql())
export const CREATE_USER_SESSIONS = sql.raw(userSessionsCreationSql())
export const CREATE_SERVICE_TOKENS = sql.raw(serviceTokensCreationSql())
