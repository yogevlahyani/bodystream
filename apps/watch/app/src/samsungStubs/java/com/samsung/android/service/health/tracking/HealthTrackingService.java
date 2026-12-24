package com.samsung.android.service.health.tracking;

import android.content.Context;
import com.samsung.android.service.health.tracking.data.HealthTrackerType;
import com.samsung.android.service.health.tracking.data.PpgType;
import java.util.Set;

/**
 * Stand-ins with the signatures from the public API reference (version 1.4.1), only so that the
 * code compiles without the SDK. They are left out as soon as the real file is in app/libs.
 */
public class HealthTrackingService {
    public HealthTrackingService(ConnectionListener listener, Context context) {}

    public void connectService() {
        throw new UnsupportedOperationException();
    }

    public void disconnectService() {
        throw new UnsupportedOperationException();
    }

    public HealthTrackerCapability getTrackingCapability() {
        throw new UnsupportedOperationException();
    }

    public HealthTracker getHealthTracker(HealthTrackerType type) {
        throw new UnsupportedOperationException();
    }

    public HealthTracker getHealthTracker(HealthTrackerType type, Set<PpgType> ppgTypes) {
        throw new UnsupportedOperationException();
    }
}
