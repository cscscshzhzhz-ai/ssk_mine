export class AppError extends Error {
  constructor(message, { status = 400, code = 'bad_request', details } = {}) {
    super(message)
    this.name = 'AppError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export class CommandError extends AppError {
  constructor(message, details) {
    super(message, { status: 400, code: 'command_error', details })
    this.name = 'CommandError'
  }
}
