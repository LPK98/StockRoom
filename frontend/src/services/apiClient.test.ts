import { describe, expect, it } from 'vitest'
import { fail, mockFetch, ok } from '../test/fetchMock'
import { api, apiRequest } from './apiClient'

describe('apiRequest', () => {
  it('returns the success envelope', async () => {
    mockFetch({ '/api/health': ok({ status: 'up' }) })
    expect(await apiRequest('/health')).toEqual({ success: true, data: { status: 'up' } })
  })

  it('sends JSON body, method and headers for POST', async () => {
    const fetchMock = mockFetch({ '/api/v1/items': ok({ id: 1 }, 201) })

    expect(await api.post('/v1/items', { name: 'Gauze' }, { 'Idempotency-Key': 'k1' })).toEqual({ id: 1 })

    const init = fetchMock.mock.calls[0][1]
    expect(init).toMatchObject({ method: 'POST', body: '{"name":"Gauze"}' })
    expect(init?.headers).toMatchObject({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'k1',
    })
  })

  it('does not send a Content-Type header on GET', async () => {
    const fetchMock = mockFetch({ '/api/health': ok({ status: 'up' }) })
    await api.get('/health')
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ Accept: 'application/json' })
  })

  it('omits undefined and empty query values', async () => {
    const fetchMock = mockFetch({ '/api/v1/items': ok([]) })
    await api.get('/v1/items', { page: 2, q: '', sort: undefined, active: false })
    expect(new URL(String(fetchMock.mock.calls[0][0])).search).toBe('?page=2&active=false')
  })

  it('throws ApiError with the server code, message and details', async () => {
    mockFetch({
      '/api/v1/items': fail(422, 'VALIDATION_ERROR', 'Invalid body', [{ path: 'name', message: 'Required' }]),
    })
    await expect(api.get('/v1/items')).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Invalid body',
      details: [{ path: 'name', message: 'Required' }],
    })
  })

  it('throws NETWORK_ERROR (status 0) when fetch rejects', async () => {
    mockFetch({ '/api/health': { networkError: true } })
    await expect(api.get('/health')).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Cannot reach the API',
    })
  })

  it('throws HTTP_ERROR when the error body is not JSON', async () => {
    mockFetch({ '/api/health': { status: 502, rawBody: '<html>Bad gateway</html>' } })
    await expect(api.get('/health')).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_ERROR',
      message: 'Request failed (502)',
    })
  })

  it('throws when a 200 response is not a JSON envelope', async () => {
    mockFetch({ '/api/health': { status: 200, rawBody: '<!doctype html>' } })
    await expect(api.get('/health')).rejects.toMatchObject({ status: 200, code: 'HTTP_ERROR' })
  })
})
