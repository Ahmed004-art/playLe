import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/notifications/notification_models.dart';
import '../../core/notifications/notifications_controller.dart';

/// App-wide alerts (Phase 14.3 - ADR-033): shows each pushed notification as
/// a snack bar on whatever screen is open, with "View" opening it. Sits above
/// the router, so it needs the app's messenger key and a way to navigate.
class NotificationAlertHost extends StatefulWidget {
  const NotificationAlertHost({
    super.key,
    required this.controller,
    required this.messengerKey,
    required this.onOpen,
    required this.child,
  });

  final NotificationsController controller;
  final GlobalKey<ScaffoldMessengerState> messengerKey;
  final void Function(String route) onOpen;
  final Widget child;

  @override
  State<NotificationAlertHost> createState() => _NotificationAlertHostState();
}

class _NotificationAlertHostState extends State<NotificationAlertHost> {
  StreamSubscription<AppNotification>? _subscription;

  @override
  void initState() {
    super.initState();
    _subscription = widget.controller.alerts.listen(_show);
  }

  void _show(AppNotification n) {
    final messenger = widget.messengerKey.currentState;
    if (messenger == null) return;
    final route = n.route;
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(n.message),
          behavior: SnackBarBehavior.floating,
          duration: const Duration(seconds: 5),
          action: route == null
              ? null
              : SnackBarAction(
                  label: 'View',
                  onPressed: () {
                    widget.controller.markRead(n).catchError((_) {});
                    widget.onOpen(route);
                  },
                ),
        ),
      );
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
