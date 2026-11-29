import 'package:flutter/material.dart';

import 'package:go_router/go_router.dart';

import 'core/auth/auth_controller.dart';
import 'core/challenges/challenges_controller.dart';
import 'core/di/service_locator.dart';
import 'core/disputes/disputes_controller.dart';
import 'core/games/games_controller.dart';
import 'core/matchmaking/matchmaking_controller.dart';
import 'core/notifications/notifications_controller.dart';
import 'core/routing/app_router.dart';
import 'core/theme/app_theme.dart';
import 'core/wallet/wallet_controller.dart';
import 'features/notifications/notification_alert_host.dart';

class PlayLeApp extends StatefulWidget {
  const PlayLeApp({super.key});

  @override
  State<PlayLeApp> createState() => _PlayLeAppState();
}

class _PlayLeAppState extends State<PlayLeApp> {
  final _messengerKey = GlobalKey<ScaffoldMessengerState>();
  late final GoRouter _router = buildAppRouter(
    sl<AuthController>(),
    sl<WalletController>(),
    sl<GamesController>(),
    sl<MatchmakingController>(),
    sl<ChallengesController>(),
    sl<DisputesController>(),
  );

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: 'PlayLe',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.dark,
      darkTheme: AppTheme.dark,
      themeMode: ThemeMode.dark,
      scaffoldMessengerKey: _messengerKey,
      routerConfig: _router,
      // App-wide alerts for new notifications (Phase 14.3 - ADR-033).
      builder: (context, child) => NotificationAlertHost(
        controller: sl<NotificationsController>(),
        messengerKey: _messengerKey,
        onOpen: (route) => _router.push(route),
        child: child ?? const SizedBox.shrink(),
      ),
    );
  }
}
