from django.urls import path

from . import views

urlpatterns = [
    path("health", views.health),
    path("geocode", views.geocode_view),
    path("trips/plan", views.plan_view),
    path("trips/heatmap", views.heatmap_view),
]
