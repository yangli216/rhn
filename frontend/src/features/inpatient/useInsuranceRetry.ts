import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { InpatientEpisode } from '../../shared/api/inpatientApi'
import type { RhnApi } from '../../shared/rhnApi'

type RetryState = {
  pending?: boolean
  error?: unknown
  receipt?: Pick<InpatientEpisode, 'id' | 'residentName' | 'episodeNo' | 'insuranceRegistration'>
  dismissed?: boolean
}
type Retries = Record<string, RetryState>

// 两个入口只读写同一机构的重试记录，不把异步回执写回当前登记表单。
export function useInsuranceRetry(api: RhnApi, organizationId: string) {
  const client = useQueryClient()
  const queryKey = ['inpatient-insurance-retries', organizationId]
  const { data: retries } = useQuery<Retries>({ queryKey, enabled: false, initialData: {} })
  const update = (id: string, state: RetryState) => {
    client.setQueryData<Retries>(queryKey, (previous) => ({ ...previous, [id]: state }))
  }
  const mutation = useMutation({
    mutationKey: [...queryKey, 'submit'],
    retry: false,
    mutationFn: async (episode: InpatientEpisode) => {
      const next = await api.inpatient.retryInsuranceRegistration(episode.id)
      if (next.id !== episode.id || next.organizationId !== organizationId || next.residentId !== episode.residentId) {
        throw new Error('医保回执与当前住院记录不一致，请刷新登记查询核对。')
      }
      return next
    },
    onError: (error, episode) => update(episode.id, { error, receipt: client.getQueryData<Retries>(queryKey)?.[episode.id]?.receipt }),
    onSuccess: ({ id, residentName, episodeNo, insuranceRegistration }) => {
      update(id, { receipt: { id, residentName, episodeNo, insuranceRegistration } })
      // 只刷新登记查询列表，避免影响下一位患者正在填写的入院表单。
      void client.invalidateQueries({
        queryKey: ['inpatient-bootstrap', organizationId],
        predicate: (query) => typeof query.queryKey[2] === 'boolean',
      })
    },
  })
  const submit = (episode: InpatientEpisode) => {
    const current = client.getQueryData<Retries>(queryKey)?.[episode.id]
    if (episode.organizationId !== organizationId || current?.pending
      || current?.receipt?.insuranceRegistration?.status === 'REGISTERED') return
    update(episode.id, { pending: true, receipt: current?.receipt })
    mutation.mutate(episode)
  }
  const dismiss = (id: string) => update(id, { ...retries[id], dismissed: true })
  return { retries, submit, dismiss }
}
