/**
 * WXT accepts strings and numbers for positional and named placeholders.
 */
type Substitution = string | number

/**
 * Builds the exact tuple required by the highest positional placeholder.
 */
type PositionalValues<
  Count extends number,
  Values extends Substitution[] = [],
> = Values['length'] extends Count
  ? Values
  : PositionalValues<Count, [...Values, Substitution]>

/**
 * WXT uses the plural count as $1 when the positional tuple is omitted.
 * Named values follow any explicit positional tuple.
 */
type MessageArguments<
  Message extends { plural: boolean; substitutions: number },
> = Message extends { plural: true; substitutions: 1 }
  ? Message extends {
      namedSubstitutions: readonly (infer Name extends string)[]
    }
    ? | [count: number, named: Record<Name, Substitution>]
      | [
          count: number,
          values: [Substitution],
          named: Record<Name, Substitution>,
        ]
    : [count: number, values?: [Substitution]]
  : [
      ...(Message['plural'] extends true ? [count: number] : []),
      ...(Message['substitutions'] extends 0
        ? []
        : [values: PositionalValues<Message['substitutions']>]),
      ...(Message extends {
        namedSubstitutions: readonly (infer Name extends string)[]
      }
        ? [named: Record<Name, Substitution>]
        : []),
    ]

/**
 * Resolve only the selected messages. Inferring from a function parameter
 * requires arguments compatible with every possible key in a union.
 */
export type TranslationArguments<
  Message extends { plural: boolean; substitutions: number },
> = (
  Message extends unknown ? (args: MessageArguments<Message>) => void : never
) extends (args: infer Args extends unknown[]) => void
  ? Args
  : never
