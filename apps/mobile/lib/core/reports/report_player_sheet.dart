import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../errors/app_exception.dart';
import 'report_repository.dart';
import '../theme/app_colors.dart';
import '../theme/app_spacing.dart';

/// How a report sheet ended.
enum ReportResult {
  /// The report was accepted.
  sent,

  /// The player already has an open report on this person here.
  alreadyReported,
}

/// Opens the report sheet for [reportedUserId] (about [matchId], if given)
/// and, once it closes, confirms the outcome with a snack bar. Returns the
/// outcome, or `null` if the player backed out.
///
/// Phase 14.5 (ADR-035). A report only reaches the admin review queue:
/// nothing happens to the reported player automatically, and they are never
/// told who reported them.
Future<ReportResult?> reportPlayer(
  BuildContext context, {
  required ReportRepository repository,
  required String reportedUserId,
  required String reportedName,
  String? matchId,
}) async {
  final messenger = ScaffoldMessenger.of(context);
  final result = await showModalBottomSheet<ReportResult>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => ReportPlayerSheet(
      repository: repository,
      reportedUserId: reportedUserId,
      reportedName: reportedName,
      matchId: matchId,
    ),
  );
  switch (result) {
    case ReportResult.sent:
      messenger.showSnackBar(
        const SnackBar(
          content: Text(
            'Report sent. Thank you - our team will review it. '
            'The player is not told who reported them.',
          ),
        ),
      );
    case ReportResult.alreadyReported:
      messenger.showSnackBar(
        const SnackBar(
          content: Text(
            "You've already reported this player here. "
            "It's waiting for review.",
          ),
        ),
      );
    case null:
      break;
  }
  return result;
}

/// The report form: a reason (required), an optional short description, and
/// a single Send button that cannot be pressed twice.
class ReportPlayerSheet extends StatefulWidget {
  const ReportPlayerSheet({
    super.key,
    required this.repository,
    required this.reportedUserId,
    required this.reportedName,
    this.matchId,
  });

  final ReportRepository repository;
  final String reportedUserId;
  final String reportedName;
  final String? matchId;

  @override
  State<ReportPlayerSheet> createState() => _ReportPlayerSheetState();
}

class _ReportPlayerSheetState extends State<ReportPlayerSheet> {
  final TextEditingController _description = TextEditingController();
  ReportReason? _reason;
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final reason = _reason;
    // One request at a time: a second tap while sending does nothing.
    if (reason == null || _submitting) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await widget.repository.submit(
        reportedUserId: widget.reportedUserId,
        reason: reason,
        description: _description.text,
        matchId: widget.matchId,
      );
      if (mounted) Navigator.of(context).pop(ReportResult.sent);
    } on NetworkException catch (e) {
      if (!mounted) return;
      if (e.statusCode == 409) {
        Navigator.of(context).pop(ReportResult.alreadyReported);
        return;
      }
      setState(() {
        _submitting = false;
        _error = switch (e.statusCode) {
          404 => "This player can't be reported here.",
          429 => e.message,
          400 => 'Please check your report and try again.',
          401 => 'Your session has expired. Please sign in again.',
          _ =>
            "Couldn't send your report. Check your connection and try again.",
        };
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = "Couldn't send your report. Please try again.";
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final inset = MediaQuery.of(context).viewInsets.bottom;
    return PopScope(
      // Not closable mid-send, so a result is never lost or duplicated.
      canPop: !_submitting,
      child: Padding(
        padding: EdgeInsets.fromLTRB(
          AppSpacing.lg,
          0,
          AppSpacing.lg,
          AppSpacing.lg + inset,
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Report ${widget.reportedName}',
                style: theme.textTheme.titleLarge,
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                widget.matchId == null
                    ? 'Our team reviews every report. Nothing happens to '
                          'the player automatically, and they are not told '
                          'who reported them.'
                    : 'About this match. Our team reviews every report. '
                          'Nothing happens to the player automatically, and '
                          'they are not told who reported them.',
                style: theme.textTheme.bodySmall,
              ),
              const SizedBox(height: AppSpacing.md),
              RadioGroup<ReportReason>(
                groupValue: _reason,
                onChanged: (value) {
                  if (_submitting) return;
                  setState(() => _reason = value);
                },
                child: Column(
                  children: [
                    for (final reason in ReportReason.values)
                      RadioListTile<ReportReason>(
                        value: reason,
                        enabled: !_submitting,
                        contentPadding: EdgeInsets.zero,
                        title: Text(reason.label),
                        subtitle: Text(reason.hint),
                      ),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              TextField(
                key: const Key('report-description'),
                controller: _description,
                enabled: !_submitting,
                // Not `maxLength`: that counts visible characters, while the
                // server counts code points (review M1).
                inputFormatters: const [
                  CodePointLengthLimitingFormatter(maxReportDescriptionLength),
                ],
                buildCounter:
                    (
                      context, {
                      required currentLength,
                      required isFocused,
                      required maxLength,
                    }) => Text(
                      '${reportDescriptionLength(_description.text)}'
                      '/$maxReportDescriptionLength',
                      style: theme.textTheme.bodySmall,
                    ),
                minLines: 2,
                maxLines: 4,
                decoration: const InputDecoration(
                  labelText: 'What happened? (optional)',
                  border: OutlineInputBorder(),
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: AppSpacing.sm),
                Text(
                  _error!,
                  style: theme.textTheme.bodyMedium?.copyWith(
                    color: AppColors.error,
                  ),
                ),
              ],
              const SizedBox(height: AppSpacing.md),
              FilledButton(
                onPressed: _reason == null || _submitting ? null : _submit,
                child: _submitting
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Send report'),
              ),
              TextButton(
                onPressed: _submitting
                    ? null
                    : () => Navigator.of(context).pop(),
                child: const Text('Cancel'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Limits a text field to [max] Unicode code points - the unit the server
/// and PostgreSQL count (review M1). An edit that would go over keeps the
/// first [max] code points, so a surrogate pair is never split.
class CodePointLengthLimitingFormatter extends TextInputFormatter {
  const CodePointLengthLimitingFormatter(this.max);

  final int max;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    if (reportDescriptionLength(newValue.text) <= max) return newValue;
    final truncated = String.fromCharCodes(newValue.text.runes.take(max));
    final offset = newValue.selection.baseOffset.clamp(0, truncated.length);
    return TextEditingValue(
      text: truncated,
      selection: TextSelection.collapsed(offset: offset),
    );
  }
}
