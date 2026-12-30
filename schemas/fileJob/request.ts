import { unique } from '@ntnyq/utils'
import * as v from 'valibot'
import { MEDIA_KINDS } from '~/constants/media'
import { DirectorySchema } from '~/schemas/archive/model'
import { DownloadRequestsSchema } from '~/schemas/download/request'
import { TaskUpdateSchema } from '~/schemas/download/task'
import { FilenameTemplateSchema } from '~/schemas/preference/download'
import { SafeIntegerSchema } from '~/schemas/shared/number'
import { RecordSchema } from '~/schemas/shared/object'
import { FILE_JOB_MESSAGES } from './messageTypes'

/**
 * The sender's tab ID selects the saved job. The page ID binds subsequent
 * task messages to the current converter document.
 */
export const GetFileJobRequestSchema = v.pipe(
  RecordSchema,
  v.strictObject({
    type: v.literal(FILE_JOB_MESSAGES.getGifJob),
    pageId: v.pipe(v.string(), v.uuid()),
  }),
)

/**
 * Only GIF conversions run in a file job tab. Each request is paired by
 * position with a distinct negative queue ID.
 */
export const FileJobSchema = v.pipe(
  RecordSchema,
  v.object({
    requests: v.pipe(
      DownloadRequestsSchema,
      v.check(requests =>
        requests.every(request => request.kind === MEDIA_KINDS.animatedGif),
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

/**
 * The converter identifies its page instance when releasing a job, reporting
 * readiness or updating a task. Task IDs are negative queue IDs.
 */
export const FileTaskMessageSchema = v.variant('type', [
  v.strictObject({
    type: v.literal(FILE_JOB_MESSAGES.releaseGifPage),
    pageId: v.pipe(v.string(), v.uuid()),
  }),
  v.strictObject({
    type: v.literal(FILE_JOB_MESSAGES.readyFileTask),
    pageId: v.pipe(v.string(), v.uuid()),
    id: v.pipe(SafeIntegerSchema, v.maxValue(-1)),
    retry: v.boolean(),
  }),
  v.strictObject({
    type: v.literal(FILE_JOB_MESSAGES.updateFileTask),
    pageId: v.pipe(v.string(), v.uuid()),
    id: v.pipe(SafeIntegerSchema, v.maxValue(-1)),
    update: TaskUpdateSchema,
  }),
])
