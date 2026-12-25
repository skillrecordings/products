import {SkillRecordingsHandler, type OutgoingResponse} from '../core'
import {alreadyUpgraded} from '../core/services/checkout-refusal'
import SkillRecordings from '.'

jest.mock('../core', () => ({SkillRecordingsHandler: jest.fn()}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('next/dist/server/api-utils/node/parse-body', () => ({}))
jest.mock('../client/get-decoded-token', () => ({getDecodedToken: jest.fn()}))

const get = async (response: OutgoingResponse) => {
  jest.mocked(SkillRecordingsHandler).mockResolvedValue(response)
  const res = {
    status: jest.fn(),
    setHeader: jest.fn(),
    send: jest.fn(),
    json: jest.fn(),
    end: jest.fn(),
  }
  const req = {method: 'GET', headers: {}, query: {}, socket: {}}
  await SkillRecordings({} as any)(req, res)
  return res
}

it('shows a refused checkout as a page, not as JSON', async () => {
  const refusal = alreadyUpgraded()
  const res = await get(refusal)
  expect(res.status).toHaveBeenCalledWith(409)
  expect(res.setHeader).toHaveBeenCalledWith(
    'Content-Type',
    'text/html; charset=utf-8',
  )
  expect(res.send.mock.calls).toEqual([[refusal.body]])
  expect(res.json).not.toHaveBeenCalled()
})

it('still answers everything else with JSON', async () => {
  const res = await get({status: 500, body: {error: true}})
  expect(res.json.mock.calls).toEqual([[{error: true}]])
  expect(res.send).not.toHaveBeenCalled()
})
