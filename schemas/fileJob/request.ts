import * as v from 'valibot'
import { DownloadRequestsSchema } from '~/schemas/download/request'
import { FilenameTemplateSchema } from '~/schemas/preference/download'
import { TaskUpdateSchema } from '~/schemas/replay/queue'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Only the sender's tab ID determines which saved job is returned.
 */
export const GetFileJobRequestSchema = v.pipe(
  RecordSchema,
  v.object({ type: v.picklist(['get-gif-job', 'get-image-job']) }),
)

/**
 * Each task tab handles either images or GIF conversions. The caller still
 * checks that the group matches the page that requested it.
 */
export const FileJobSchema = v.pipe(
  RecordSchema,
  v.object({
    requests: v.pipe(
      DownloadRequestsSchema,
      v.check(
        requests =>
          requests.every(request => request.type === 'download-image')
          || requests.every(request => request.kind === 'animated_gif'),
      ),
    ),
    queueIds: v.optional(v.array(v.pipe(SafeIntegerSchema, v.maxValue(-1)))),
    filenameTemplate: FilenameTemplateSchema,
    saveAs: v.boolean(),
  }),
  v.check(
    job =>
      !job.queueIds
      || (job.queueIds.length === job.requests.length
        && new Set(job.queueIds).size === job.queueIds.length),
  ),
)

/**
 * Validated jobs are non-empty and homogeneous, so the first request
 * identifies the task page allowed to restore the group.
 */
export function matchesFileJobPage(
  job: v.InferOutput<typeof FileJobSchema>,
  isImageJob: boolean,
) {
  const expectedType = isImageJob ? 'download-image' : 'download-video'

  return job.requests[0]?.type === expectedType
}

/**
 * A successful lookup must include a restorable job. A storage failure can
 * return only the failure flag.
 */
export const FileJobResponseSchema = v.pipe(
  RecordSchema,
  v.variant('ok', [
    v.object({ ok: v.literal(true), job: FileJobSchema }),
    v.object({ ok: v.literal(false), error: v.optional(v.string()) }),
  ]),
)

export const FileTaskMessageSchema = v.strictObject({
  type: v.literal('update-file-task'),
  id: v.pipe(SafeIntegerSchema, v.maxValue(-1)),
  update: TaskUpdateSchema,
  retry: v.optional(v.boolean()),
})
