import { unique } from '@ntnyq/utils'
import * as v from 'valibot'
import { DirectorySchema } from '~/schemas/archive/model'
import { DownloadRequestsSchema } from '~/schemas/download/request'
import { TaskUpdateSchema } from '~/schemas/download/task'
import { FilenameTemplateSchema } from '~/schemas/preference/download'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'

/**
 * Only the sender's tab ID determines which saved job is returned.
 */
export const GetFileJobRequestSchema = v.pipe(
  RecordSchema,
  v.object({ type: v.literal('get-gif-job') }),
)

/**
 * Only GIF conversions run in a file job tab.
 */
export const FileJobSchema = v.pipe(
  RecordSchema,
  v.object({
    requests: v.pipe(
      DownloadRequestsSchema,
      v.check(requests =>
        requests.every(request => request.kind === 'animated_gif'),
      ),
    ),
    queueIds: v.array(v.pipe(SafeIntegerSchema, v.maxValue(-1))),
    directories: v.optional(v.array(DirectorySchema)),
    filenameTemplate: FilenameTemplateSchema,
    saveAs: v.boolean(),
  }),
  v.check(
    job =>
      job.queueIds.length === job.requests.length
      && unique(job.queueIds).length === job.queueIds.length,
  ),
)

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

export const FileTaskMessageSchema = v.variant('type', [
  v.strictObject({
    type: v.literal('ready-file-task'),
    id: v.pipe(SafeIntegerSchema, v.maxValue(-1)),
    retry: v.boolean(),
  }),
  v.strictObject({
    type: v.literal('update-file-task'),
    id: v.pipe(SafeIntegerSchema, v.maxValue(-1)),
    update: TaskUpdateSchema,
  }),
])
